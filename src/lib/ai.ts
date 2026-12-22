import { getSetting, setSetting, getDb } from "@/db";
import { sql } from "drizzle-orm";
import { DEFINITION_BY_SYMBOL, ALL_DEFINITIONS } from "./catalog";
import type { AnalysisAsset, AssetKind } from "./types";
import { clamp, truncate } from "./util";

export type AiProvider = "anthropic" | "openai" | "gemini";

export interface AiConfig {
  provider: AiProvider | null;
  model: string | null;
  source: "env" | "shared" | null;
  key: string | null;
  baseUrl?: string;
}

export interface AiStatus {
  configured: boolean;
  provider: AiProvider | null;
  model: string | null;
  source: "env" | "shared" | null;
  sharedKeyPreview: string | null;
  dailyLimit: number;
  dailyUsed: number;
  remaining: number;
  fallback: "lexicon";
}

export class AiLimitError extends Error {
  constructor() {
    super("AI daily limit reached");
    this.name = "AiLimitError";
  }
}

function dailyLimit(): number {
  const parsed = Number.parseInt(process.env.AI_DAILY_LIMIT ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 500;
}

function todayKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function usageKey(date = new Date()): string {
  return `ai_usage_${todayKey(date)}`;
}

export function maskKey(key: string): string {
  if (key.length <= 10) return "••••••";
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

export async function getAiUsage(): Promise<number> {
  const raw = await getSetting(usageKey());
  const parsed = Number.parseInt(raw ?? "0", 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function incrementAiUsage(): Promise<void> {
  const db = await getDb();
  const key = usageKey();
  await db.execute(sql`
    INSERT INTO settings (key, value, updated_at)
    VALUES (${key}, '1', now())
    ON CONFLICT (key) DO UPDATE
    SET value = (COALESCE(NULLIF(settings.value, '')::int, 0) + 1)::text, updated_at = now()
  `);
}

export async function getAiConfig(): Promise<AiConfig> {
  const anthropicEnv = process.env.ANTHROPIC_API_KEY?.trim();
  if (anthropicEnv) {
    return {
      provider: "anthropic",
      model: process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-4-5",
      source: "env",
      key: anthropicEnv,
    };
  }

  // Wspólny klucz ustawiony przez administratora (POST /api/settings z ADMIN_TOKEN).
  const shared = await getSetting("shared_anthropic_key").catch(() => null);
  if (shared?.trim()) {
    return {
      provider: "anthropic",
      model: process.env.ANTHROPIC_MODEL?.trim() || "claude-haiku-4-5",
      source: "shared",
      key: shared.trim(),
    };
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      provider: "openai",
      model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
      source: "env",
      key: openaiKey,
      baseUrl: (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return {
      provider: "gemini",
      model: process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash",
      source: "env",
      key: geminiKey,
    };
  }

  return { provider: null, model: null, source: null, key: null };
}

export async function getAiStatus(): Promise<AiStatus> {
  const config = await getAiConfig();
  const used = await getAiUsage();
  const limit = dailyLimit();
  const shared = await getSetting("shared_anthropic_key").catch(() => null);
  return {
    configured: Boolean(config.provider && config.key),
    provider: config.provider,
    model: config.model,
    source: config.source,
    sharedKeyPreview: shared?.trim() ? maskKey(shared.trim()) : null,
    dailyLimit: limit,
    dailyUsed: used,
    remaining: Math.max(0, limit - used),
    fallback: "lexicon",
  };
}

/** Czy można użyć AI teraz (klucz + limit dzienny). */
export async function isAiAvailable(): Promise<boolean> {
  const config = await getAiConfig();
  if (!config.provider || !config.key) return false;
  const used = await getAiUsage();
  return used < dailyLimit();
}

async function callAnthropic(config: AiConfig, prompt: string, maxTokens: number): Promise<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": config.key!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: maxTokens,
      temperature: 0.2,
      system:
        "Jesteś precyzyjnym analitykiem rynku. Odpowiadasz wyłącznie poprawnym JSON, bez komentarzy i bez markdown. Nie wymyślasz faktów ani liczb.",
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Anthropic ${response.status}: ${body.slice(0, 200)}`);
  }
  const data = (await response.json()) as { content?: Array<{ type?: string; text?: string }> };
  return (data.content ?? [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

async function callOpenAiCompatible(config: AiConfig, prompt: string, maxTokens: number): Promise<string> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.key}`,
    },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        {
          role: "system",
          content:
            "Jesteś precyzyjnym analitykiem rynku. Odpowiadasz wyłącznie poprawnym JSON, bez komentarzy i bez markdown. Nie wymyślasz faktów ani liczb.",
        },
        { role: "user", content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`OpenAI-compatible ${response.status}: ${body.slice(0, 200)}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => part.text ?? "").join("\n");
  return "";
}

async function callGemini(config: AiConfig, prompt: string, maxTokens: number): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model ?? "gemini-2.0-flash")}:generateContent?key=${encodeURIComponent(config.key ?? "")}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: "Jesteś precyzyjnym analitykiem rynku. Odpowiadasz wyłącznie poprawnym JSON, bez komentarzy i bez markdown. Nie wymyślasz faktów ani liczb." }],
      },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Gemini ${response.status}: ${body.slice(0, 200)}`);
  }
  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("\n");
}

/**
 * Jedno wywołanie AI. Rzuca AiLimitError przy przekroczeniu limitu dziennego.
 * Licznik ai_usage_YYYY-MM-DD rośnie tylko po udanej odpowiedzi.
 */
export async function callAi(prompt: string, maxTokens = 1800): Promise<string> {
  const config = await getAiConfig();
  if (!config.provider || !config.key) throw new Error("AI is not configured");
  const used = await getAiUsage();
  if (used >= dailyLimit()) throw new AiLimitError();

  let text: string;
  if (config.provider === "anthropic") text = await callAnthropic(config, prompt, maxTokens);
  else if (config.provider === "openai") text = await callOpenAiCompatible(config, prompt, maxTokens);
  else text = await callGemini(config, prompt, maxTokens);

  await incrementAiUsage();
  return text;
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("AI response is not valid JSON");
  }
}

const VALID_KINDS: AssetKind[] = ["stock", "crypto", "commodity", "index", "other"];
const VALID_MARKETS = ["US", "GPW", "crypto", "commodity", "index", "other"];

export interface AiResultAsset extends AnalysisAsset {
  yahooSymbol: string | null;
  coingeckoId: string | null;
  catalog: boolean;
  dynamic: boolean;
}

function compactDictionary(): string {
  return ALL_DEFINITIONS.map((a) => `${a.symbol}:${a.name}`).join("; ");
}

/**
 * Model czyta cały materiał, wykrywa aktywa (także spoza katalogu) i ocenia
 * każde aktywo na fragmencie, który jego dotyczy.
 */
export async function askAiForAnalysis(input: {
  title: string;
  author?: string | null;
  content: string;
}): Promise<AiResultAsset[]> {
  const excerpt = truncate(input.content, 11_000);
  const prompt = `Przeanalizuj materiał o rynkach finansowych i zwróć WYŁĄCZNIE obiekt JSON.

ZASADY WYKRYWANIA AKTYWÓW:
- Wykryj aktywa, których materiał naprawdę dotyczy: po tickerze, nazwie spółki, produkcie, marce, polskiej odmianie nazwy (np. "Orlenu" → PKN, "Tesli" → TSLA) oraz po kontekście.
- Aktywa spoza słownika też wykrywaj (np. GME, RKLB, nowe tickery). Dla nich podaj nazwę, jeśli wynika z tekstu, a w polu "kind" wpisz "other", "market" "other".
- Pomijaj przypadkowe słowa (np. "Apple Music" w opisie teledysku to nie AAPL, chyba że materiał dotyczy spółki Apple).
- Maksymalnie 8 najważniejszych aktywów.

ZASADY OCENY (bardzo ważne):
- Oceniaj każde aktywo OSOBNO, tylko na podstawie zdań/klauzul, które dotyczą tego aktywa. Nie oceniaj całego filmu jednym sentymentem.
- Jeśli materiał mówi "GME rośnie, a TSLA spada", to GME ma ocenę dodatnią, a TSLA ujemną.
- "sentiment": liczba od -1 do 1. -1 = bardzo negatywnie, 0 = neutralnie/mieszanie, 1 = bardzo pozytywnie. Jeśli aktywo jest tylko wymienione bez oceny, daj 0.
- "reason": jedno krótkie zdanie po polsku wyjaśniające ocenę.
- "reasons": lista maksymalnie 6 KONKRETNYCH powodów zmiany ceny z tego materiału, od najważniejszego: fakty, liczby, ceny, cele cenowe, katalizatory. Nie wymyślaj niczego, czego nie ma w tekście. Jeśli brak konkretów, zostaw pustą listę.
- "name": nazwa aktywa. "kind": stock|crypto|commodity|index|other. "market": US|GPW|crypto|commodity|index|other.

SŁOWNIK (symbol:nazwa): ${compactDictionary()}

FORMAT ODPOWIEDZI:
{"assets":[{"symbol":"NVDA","name":"NVIDIA","kind":"stock","market":"US","sentiment":0.5,"reason":"...","reasons":["...","..."]}]}

TYTUŁ: ${truncate(input.title, 300)}
AUTOR: ${truncate(input.author ?? "", 120)}
TREŚĆ:
"""
${excerpt}
"""`;

  const raw = await callAi(prompt, 2200);
  const parsed = extractJson(raw) as { assets?: unknown };
  if (!parsed || !Array.isArray(parsed.assets)) return [];

  const seen = new Set<string>();
  const results: AiResultAsset[] = [];
  for (const item of parsed.assets as Array<Record<string, unknown>>) {
    if (!item || typeof item !== "object") continue;
    const symbol = String(item.symbol ?? "").trim().toUpperCase().replace(/^\$/, "").replace(/[^A-Z0-9.\-]/g, "").slice(0, 10);
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);

    const known = DEFINITION_BY_SYMBOL.get(symbol);
    const rawKind = String(item.kind ?? "").toLowerCase();
    const rawMarket = String(item.market ?? "");
    const kind: AssetKind = known ? known.kind : VALID_KINDS.includes(rawKind as AssetKind) ? (rawKind as AssetKind) : "other";
    const market = known ? known.market : VALID_MARKETS.includes(rawMarket) ? rawMarket : "other";
    const name = known?.name || truncate(String(item.name ?? symbol), 80) || symbol;
    const sentimentRaw = item.sentiment;
    const sentiment =
      sentimentRaw === null || sentimentRaw === undefined || sentimentRaw === ""
        ? null
        : Number.isFinite(Number(sentimentRaw))
          ? Math.round(clamp(Number(sentimentRaw), -1, 1) * 1000) / 1000
          : null;
    const reasons = Array.isArray(item.reasons)
      ? item.reasons
          .filter((r): r is string => typeof r === "string" && r.trim().length > 0)
          .map((r) => truncate(r, 320))
          .slice(0, 6)
      : [];
    const reason =
      typeof item.reason === "string" && item.reason.trim()
        ? truncate(item.reason, 220)
        : reasons[0] ?? null;

    results.push({
      symbol,
      name,
      kind,
      market,
      yahooSymbol: known?.yahooSymbol ?? null,
      coingeckoId: known?.coingeckoId ?? null,
      sentiment,
      reason,
      reasons,
      method: "claude",
      catalog: Boolean(known && DEFINITION_BY_SYMBOL.has(symbol)),
      dynamic: !known,
    });
  }
  return results.slice(0, 8);
}

/** Pomocnicza funkcja dla /api/settings — zapisuje wspólny klucz w bazie. */
export async function saveSharedAnthropicKey(key: string): Promise<void> {
  await setSetting("shared_anthropic_key", key.trim());
}
