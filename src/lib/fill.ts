import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { materials, type MaterialRow } from "@/db/schema";
import { DEFINITION_BY_SYMBOL } from "./catalog";
import { fetchContent } from "./content";
import { heuristicReasons, oneLineReason, relevantFragment, scoreWithLexicon } from "./sentiment";
import { errorMessage, truncate } from "./util";

export interface FillSummary {
  checked: number;
  updatedMaterials: number;
  dates: number;
  titles: number;
  authors: number;
  views: number;
  sentiments: number;
  reasons: number;
  errors: string[];
  durationMs: number;
}

/** Ponowne przeliczenie sentymentu (słownik) dla materiałów bez oceny. */
export async function recomputeMissingSentiments(limit = 250): Promise<{ checked: number; sentiments: number; reasons: number }> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(materials)
    .where(or(isNull(materials.sentiment), eq(materials.sentimentMethod, "none")))
    .orderBy(desc(materials.createdAt))
    .limit(limit);

  let sentiments = 0;
  let reasonsCount = 0;
  for (const row of rows) {
    const def = DEFINITION_BY_SYMBOL.get(row.assetSymbol);
    const shape = { symbol: row.assetSymbol, name: def?.name ?? row.assetSymbol, aliases: def?.aliases ?? [] };
    const fullText = [row.title ?? "", row.description ?? ""].filter(Boolean).join("\n");
    if (!fullText.trim()) continue;
    const fragment = relevantFragment(fullText, shape);
    const lexicon = scoreWithLexicon(fragment);
    if (lexicon.sentiment === null) continue;

    const existingReasons = row.reasons ? (JSON.parse(row.reasons) as string[]).length : 0;
    const needsReasons = existingReasons === 0;
    const reasons = needsReasons ? heuristicReasons(fullText, shape, 6) : [];
    const reason = row.reason ?? oneLineReason(reasons, fragment, shape);

    await db
      .update(materials)
      .set({
        sentiment: lexicon.sentiment,
        sentimentMethod: "lexicon",
        ...(needsReasons ? { reasons: JSON.stringify(reasons.slice(0, 6)), reason: reason ? truncate(reason, 220) : null } : {}),
      })
      .where(eq(materials.id, row.id));
    sentiments++;
    if (needsReasons && (reasons.length || reason)) reasonsCount++;
  }
  return { checked: rows.length, sentiments, reasons: reasonsCount };
}

async function fetchRowsToEnrich(youtubeLimit: number): Promise<MaterialRow[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(materials)
    .where(
      or(
        and(
          eq(materials.platform, "youtube"),
          or(isNull(materials.publishedAt), isNull(materials.title), isNull(materials.author), isNull(materials.engagement)),
        ),
        and(eq(materials.platform, "tiktok"), or(isNull(materials.publishedAt), isNull(materials.title), isNull(materials.author))),
      ),
    )
    .orderBy(desc(materials.createdAt))
    .limit(80);

  let youtubeTaken = 0;
  let otherTaken = 0;
  const selected: MaterialRow[] = [];
  for (const row of rows) {
    if (row.platform === "youtube") {
      if (youtubeTaken >= youtubeLimit) continue;
      youtubeTaken++;
    } else {
      if (otherTaken >= 4) continue;
      otherTaken++;
    }
    selected.push(row);
  }
  return selected;
}

/**
 * Uzupełnianie luk (POST /api/fill):
 * - wyświetlenia YouTube, tytuły, autorzy i daty z oEmbed/tikwm/strony,
 * - przeliczenie sentymentu i powodów ze słownika.
 * Limit YouTube na jedno wywołanie chroni przed blokadą źródła.
 */
export async function fillGaps(options: { youtubeLimit?: number } = {}): Promise<FillSummary> {
  const started = Date.now();
  const db = await getDb();
  const summary: FillSummary = {
    checked: 0,
    updatedMaterials: 0,
    dates: 0,
    titles: 0,
    authors: 0,
    views: 0,
    sentiments: 0,
    reasons: 0,
    errors: [],
    durationMs: 0,
  };

  const youtubeLimit = Math.max(0, Math.min(20, options.youtubeLimit ?? 6));
  const selected = youtubeLimit > 0 ? await fetchRowsToEnrich(youtubeLimit) : [];
  summary.checked = selected.length;

  // Jedno pobranie na URL, aktualizacja wszystkich wierszy tego materiału.
  const byUrl = new Map<string, MaterialRow[]>();
  for (const row of selected) {
    const list = byUrl.get(row.url) ?? [];
    list.push(row);
    byUrl.set(row.url, list);
  }

  let cursor = 0;
  const urlEntries = [...byUrl.entries()];
  const workers = Array.from({ length: Math.min(2, urlEntries.length) }, async () => {
    while (cursor < urlEntries.length) {
      const [url, rows] = urlEntries[cursor++];
      try {
        const content = await fetchContent(url);
        if (!content.text && !content.title && !content.publishedAt) continue;
        for (const row of rows) {
          const updates: Partial<typeof materials.$inferInsert> = {};
          if (!row.title && content.title) {
            updates.title = truncate(content.title, 300);
            summary.titles++;
          }
          if (!row.author && content.author) {
            updates.author = truncate(content.author, 160);
            updates.authorUrl = content.authorUrl ?? row.authorUrl ?? null;
            summary.authors++;
          }
          if (!row.publishedAt && content.publishedAt) {
            updates.publishedAt = content.publishedAt;
            summary.dates++;
          }
          if (row.platform === "youtube" && row.engagement === null && content.engagement !== null) {
            updates.engagement = content.engagement;
            summary.views++;
          }
          if ((!row.description || row.description.length < 80) && content.description && content.description.length > (row.description?.length ?? 0)) {
            updates.description = truncate(content.description, 4000);
          }
          if (Object.keys(updates).length) {
            await db.update(materials).set(updates).where(eq(materials.id, row.id));
            summary.updatedMaterials++;
          }
        }
      } catch (error) {
        summary.errors.push(`${url.slice(0, 60)}:${errorMessage(error).slice(0, 70)}`);
      }
    }
  });
  await Promise.all(workers);

  const recomputed = await recomputeMissingSentiments(250);
  summary.sentiments = recomputed.sentiments;
  summary.reasons = recomputed.reasons;
  summary.errors = summary.errors.slice(0, 10);
  summary.durationMs = Date.now() - started;
  return summary;
}

/** Wyszukuje materiały z brakującą datą publikacji (do statusu / harmonogramu). */
export async function countMissingDates(): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(materials)
    .where(isNull(materials.publishedAt));
  return rows[0]?.cnt ?? 0;
}
