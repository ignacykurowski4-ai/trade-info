import {
  ALL_DEFINITIONS,
  AMBIGUOUS_TERMS,
  CASHTAG_STOPWORDS,
  CRYPTO_LOWERCASE_STRICT,
  DEFINITION_BY_SYMBOL,
} from "./catalog";
import type { AssetKind, CatalogAsset } from "./types";
import { clamp } from "./util";

export interface DetectedAsset {
  symbol: string;
  name: string;
  kind: AssetKind | "other";
  market: string;
  yahooSymbol: string | null;
  coingeckoId: string | null;
  score: number;
  firstIndex: number;
  catalog: boolean;
  dynamic: boolean;
  matched: string[];
}

const MARKET_CONTEXT =
  /\b(akcj[a-ząćęłńóśźż]*|stock[s]?|shares?|share price|earnings|market cap|kapitalizacj[a-ząćęłńóśźż]*|notowani[a-ząćęłńóśźż]*|ticker|trading|inwest[a-ząćęłńóśźż]*|invest[a-z]*|giełd[a-ząćęłńóśźż]*|gield[a-ząćęłńóśźż]*|walor[a-ząćęłńóśźż]*|kurs[a-ząćęłńóśźż]*|wycen[a-ząćęłńóśźż]*|valuation|crypto|kryptowalut[a-ząćęłńóśźż]*|bitcoin|ethereum|dividend[a-z]*|dywidend[a-ząćęłńóśźż]*|ipo|nasdaq|nyse|gpw|wall street|s&p|forecast|prognoz[a-ząćęłńóśźż]*|analityk[a-ząćęłńóśźż]*|analyst[s]?|revenue|przychod[a-ząćęłńóśźż]*|zysk[a-ząćęłńóśźż]*|profit[s]?|short squeeze|squeeze|rally|rosn[a-ząćęłńóśźż]*|spad[a-ząćęłńóśźż]*|wzrost[a-ząćęłńóśźż]*|spadek[a-ząćęłńóśźż]*|surge[sd]?|plunge[sd]?|soar[a-z]*|tumble[sd]?|pump|dump|bullish|bearish|to the moon|moon|ape[s]?|ceny|price[s]?|quarter(?:ly)? results|wyniki kwartalne|raport kwartalny|buy rating|sell rating|price target|cel cenowy|hossa|bessa|kupuj[a-ząćęłńóśźż]*|sprzedaj[a-ząćęłńóśźż]*)\b|[$#][A-Za-z]{1,6}\b/i;

const URL_PATTERN = /https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|\b[a-z0-9][a-z0-9-]*\.(?:com|pl|net|org|io|co|app|tv|me|ly|be|gg|xyz|info|eu|de|uk|finance|news|link|to|ai)(?:\/[^\s<>"']*)?/gi;

export function stripUrls(text: string): string {
  return text.replace(URL_PATTERN, " ");
}

export function hasMarketContext(text: string): boolean {
  return MARKET_CONTEXT.test(stripUrls(text));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Wzorzec nazwy z polską odmianą:
 * - ostatni wyraz zakończony spółgłoską: rdzeń + do 3 liter końcówki ("Orlenu", "Tesli" itd.),
 * - ostatni wyraz zakończony samogłoską: wymiana końcówki ("Tesla" → "Tesli", "NVIDIA" → "Nvidii"),
 * - possessivum "'s" / "'a" ("Apple'a").
 */
function namePattern(term: string): RegExp {
  const tokens = term.trim().split(/\s+/);
  const last = tokens.pop() ?? "";
  let lastPattern: string;
  let suffix = "";
  if (!last) {
    lastPattern = "";
  } else {
    const lower = last.toLowerCase();
    const finalChar = lower.slice(-1);
    const vowel = /[aąeęioóuy]/.test(finalChar);
    if (vowel && last.length >= 4) {
      lastPattern = escapeRegex(last.slice(0, -1));
      // Końcówka fleksyjna jest wymagana — inaczej "Alexa" łapałaby imię "Alex".
      suffix = "(?:a|as|es|i|y|ę|ą|e|ie|o|u|om|ami|ach|s)";
    } else if (!vowel && /[\p{L}]$/u.test(last)) {
      lastPattern = escapeRegex(last);
      suffix = "(?:[a-ząćęłńóśźż]{0,3})?";
    } else {
      lastPattern = escapeRegex(last);
    }
    lastPattern = lastPattern
      .replace(/\\-|[-–]/g, "[\\s\\-–]?")
      .replace(/['’]/g, "['’]?")
      .replace(/\\\+/g, "\\+?");
  }
  const head = tokens.map((token) =>
    escapeRegex(token)
      .replace(/\\-|[-–]/g, "[\\s\\-–]?")
      .replace(/['’]/g, "['’]?")
      .replace(/\\\+/g, "\\+?"),
  );
  const body = [...head, lastPattern].filter(Boolean).join("[\\s\\-–]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}${suffix}(?:['’](?:s|a|u|em|ze)?)?(?![\\p{L}\\p{N}])`, "iu");
}

interface NameMatcher {
  asset: CatalogAsset;
  term: string;
  normalized: string;
  regex: RegExp;
  kind: "name" | "alias";
  score: number;
}

const NAME_MATCHERS: NameMatcher[] = [];
const CASHTAG_LOOKUP = new Map<string, CatalogAsset>();

function compact(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

for (const asset of ALL_DEFINITIONS) {
  CASHTAG_LOOKUP.set(asset.symbol.toUpperCase(), asset);
  CASHTAG_LOOKUP.set(compact(asset.name), asset);
  NAME_MATCHERS.push({
    asset,
    term: asset.name,
    normalized: asset.name.toLowerCase(),
    regex: namePattern(asset.name),
    kind: "name",
    score: 52,
  });
  for (const alias of asset.aliases ?? []) {
    if (alias.trim().length < 3) continue;
    CASHTAG_LOOKUP.set(compact(alias), asset);
    NAME_MATCHERS.push({
      asset,
      term: alias,
      normalized: alias.toLowerCase(),
      regex: namePattern(alias),
      kind: "alias",
      score: 42,
    });
  }
}

interface HitAccumulator {
  asset: CatalogAsset;
  dynamic: boolean;
  score: number;
  firstIndex: number;
  matched: Set<string>;
  explicitTicker: boolean;
}

function addHit(
  hits: Map<string, HitAccumulator>,
  asset: CatalogAsset,
  score: number,
  index: number,
  evidence: string,
  dynamic = false,
  explicitTicker = false,
) {
  if (CASHTAG_STOPWORDS.has(asset.symbol) && dynamic) return;
  const existing = hits.get(asset.symbol);
  if (existing) {
    existing.score = Math.max(existing.score, score);
    existing.firstIndex = Math.min(existing.firstIndex, index);
    existing.matched.add(evidence);
    existing.explicitTicker = existing.explicitTicker || explicitTicker;
  } else {
    hits.set(asset.symbol, {
      asset,
      dynamic,
      score,
      firstIndex: index,
      matched: new Set([evidence]),
      explicitTicker,
    });
  }
}

function needsContext(asset: CatalogAsset, normalizedTerm: string): boolean {
  return AMBIGUOUS_TERMS.has(normalizedTerm) || (Boolean(asset.ambiguous) && normalizedTerm === asset.name.toLowerCase());
}

/**
 * Wykrywa aktywa w tekście bez AI.
 * Kolejność sygnałów: cashtag → ticker → nazwa (z odmianą) → alias produktu.
 */
export function detectAssets(rawText: string, options: { limit?: number } = {}): DetectedAsset[] {
  const text = stripUrls(rawText);
  if (!text.trim()) return [];
  const context = hasMarketContext(text);
  const hits = new Map<string, HitAccumulator>();

  // 1. Cashtagi i hashtagi: $TSLA, #BTC, $GME.
  const cashtagRegex = /(?<![\p{L}\p{N}])[$#]([A-Za-z][A-Za-z0-9]{0,9}(?:\.[A-Za-z]{1,4})?)(?![\p{L}\p{N}])/gu;
  for (const match of text.matchAll(cashtagRegex)) {
    const token = match[1].toUpperCase();
    const isHashtag = match[0].startsWith("#");
    if (CASHTAG_STOPWORDS.has(token)) continue;
    const index = match.index ?? 0;
    const known = DEFINITION_BY_SYMBOL.get(token) ?? CASHTAG_LOOKUP.get(compact(token));
    if (known) {
      addHit(hits, known, 100, index, `$${token}`, false, true);
      continue;
    }
    // Hashtagi spoza słownika (np. #buythedip) to nie tickery — tylko $GME tworzy aktywo dynamiczne.
    if (isHashtag) continue;
    // Tickery dynamiczne mają sens tylko jako krótkie symbole literowe (1–5 znaków).
    if (!/^[A-Z]{1,5}$/.test(token)) continue;
    // Cashtag spoza słownika: wymaga innego kontekstu rynkowego niż on sam.
    const withoutThis = text.slice(0, index) + " " + text.slice(index + match[0].length);
    if (hasMarketContext(withoutThis)) {
      addHit(
        hits,
        {
          symbol: token,
          name: token,
          kind: "other",
          market: "other",
          aliases: [],
        },
        90,
        index,
        `$${token}`,
        true,
        true,
      );
    }
  }

  // 2. Tickery wielkimi literami jako osobne słowa.
  for (const asset of ALL_DEFINITIONS) {
    const symbol = asset.symbol.toUpperCase();
    if (symbol.length < 2 || symbol === "WIG" || symbol === "GOLD" || symbol === "SILVER" || symbol === "OIL" || symbol === "GAS" || symbol === "COPPER") {
      // Poniżej i tak sprawdzamy je z kontekstem — dla jasności kodu zostawiamy osobną gałąź.
      if (!AMBIGUOUS_TERMS.has(symbol.toLowerCase())) continue;
    }
    const escaped = escapeRegex(symbol).replace(/\\\./g, "\\.");
    const regex = new RegExp(`(?<![A-Za-z0-9.$#])${escaped}(?![A-Za-z0-9])`, "g");
    for (const match of text.matchAll(regex)) {
      if (AMBIGUOUS_TERMS.has(symbol.toLowerCase()) && !context) continue;
      addHit(hits, asset, 82, match.index ?? 0, symbol, false, true);
      break;
    }
  }

  // 3. Krypto małymi literami: btc, doge, xrp, eth (oraz sol/ada tylko z kontekstem).
  for (const asset of ALL_DEFINITIONS) {
    if (asset.kind !== "crypto") continue;
    const symbol = asset.symbol.toUpperCase();
    if (!["BTC", "DOGE", "XRP", "ETH", "SOL", "ADA"].includes(symbol)) continue;
    const strict = CRYPTO_LOWERCASE_STRICT.has(symbol);
    const regex = new RegExp(`(?<![\\p{L}\\p{N}$#])${escapeRegex(symbol.toLowerCase())}(?![\\p{L}\\p{N}])`, strict ? "gu" : "giu");
    for (const match of text.matchAll(regex)) {
      if (strict && !context) continue;
      addHit(hits, asset, strict ? 60 : 70, match.index ?? 0, symbol.toLowerCase());
    }
  }

  // 4. Nazwy, polska odmiana, aliasy produktów i marek.
  for (const matcher of NAME_MATCHERS) {
    const found = matcher.regex.exec(text);
    if (!found) continue;
    if (needsContext(matcher.asset, matcher.normalized) && !context) {
      // Bez kontekstu rynkowego "Apple Music" nie jest sygnałem dla AAPL.
      continue;
    }
    addHit(hits, matcher.asset, matcher.score, found.index ?? 0, found[0]);
  }

  const detected: DetectedAsset[] = [...hits.values()]
    .map((hit) => {
      const inCatalog = DEFINITION_BY_SYMBOL.has(hit.asset.symbol) && !hit.dynamic;
      const definition = inCatalog ? DEFINITION_BY_SYMBOL.get(hit.asset.symbol)! : hit.asset;
      return {
        symbol: definition.symbol,
        name: definition.name,
        kind: inCatalog ? definition.kind : ("other" as const),
        market: inCatalog ? definition.market : "other",
        yahooSymbol: definition.yahooSymbol ?? null,
        coingeckoId: definition.coingeckoId ?? null,
        score: hit.score,
        firstIndex: hit.firstIndex,
        catalog: inCatalog,
        dynamic: !inCatalog,
        matched: [...hit.matched],
      };
    })
    .sort((a, b) => b.score - a.score || a.firstIndex - b.firstIndex);

  return typeof options.limit === "number" ? detected.slice(0, options.limit) : detected;
}

/** Procent dominującego wydźwięku: 0..1 → 50..100%. */
export function dominantPercent(sentiment: number | null | undefined): number | null {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return null;
  return Math.round(50 + clamp(Math.abs(sentiment), 0, 1) * 50);
}

export function normalizeSymbol(value: string): string {
  return value.trim().toUpperCase().slice(0, 12);
}
