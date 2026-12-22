import type { CatalogAsset, SentimentLabelKey } from "./types";
import { clamp, stripHtml, truncate } from "./util";

type Signal = { regex: RegExp; strong?: boolean };

function signals(patterns: Array<string | [string, boolean?]>): Signal[] {
  return patterns.map((entry) => {
    const [pattern, strong] = Array.isArray(entry) ? entry : [entry, false];
    return { regex: new RegExp(pattern, "giu"), strong: Boolean(strong) };
  });
}

// Słownik PL/EN. Mocne sygnały mają wagę ×2 (4 zamiast 2).
const POSITIVE: Signal[] = signals([
  String.raw`\b(buy|buys|buying|bullish|rally|rallies|rallied|rallying|surge[sd]?|soar(?:s|ed|ing)?|jump(?:s|ed|ing)?|gain(?:s|ed|ing)?|rise[s]?|rising|rose|climb(?:s|ed|ing)?|beats?|beating|upgrade[sd]?|outperform(?:s|ed|ing)?|upside|rebound(?:s|ed|ing)?|recover(?:y|s|ed|ing)?|profit(?:s|able)?|growth|expands?|expansion|positive|bottomed|accumulat(?:e|ing|ion)|breakout|record (?:high|revenue|quarter|profit|sales|\$[\d.,]+)|raised (?:guidance|target|outlook|forecast)|price target raised|beat(?:ing)? (?:expectations|estimates)|beat on|top(?:ped)? estimates)\b`,
  String.raw`\b(strong (?:buy|results|quarter|demand|growth)|fundamentals? (?:strong|improving)|margin expansion|market share gains?|dividend hike|dividend increase|share buyback|buyback|approval|breakthrough|partnership|contract win|big order|huge order)\b`,
  String.raw`\b(pozytywn[a-ząćęłńóśźż]*|hossa|bycz[a-ząćęłńóśźż]*|wzrost[a-ząćęłńóśźż]*|wzro(sn|ś)[a-ząćęłńóśźż]*|rosn[ieą]|rośnie|rosną|szybuje|szybują|wzbi(ja|ł|ła|li)|przebi(ja|ł|ła)|rekord[a-ząćęłńóśźż]*|odbicie|odbija|umocni(ł|ła|ł się|ły)|zwyżk[a-ząćęłńóśźż]*|drożeje|zdroża[łl]|aprecjacja|zyskuje|zyskują|skokowo|silne wyniki|poprawa wyników|podnosi cel|podniosła cel|podwyższa cenę docelową|podwyżka ceny docelowej|rekomendacja kupuj|kupuj|akumulacja|przełamanie oporu)\b`,
  String.raw`\b(strong|solid|stellar|impressive|exploding|explodes|exploded|blowout|parabolic|skyrocket\w*|moon(?:ing)?|short squeeze|to the moon|crushed? (?:earnings|estimates)|smashed? (?:earnings|estimates)|raised guidance|record profit|all[- ]time high|all[- ]time highs|once[- ]in[- ]a[- ]lifetime|generational (?:buy|opportunity)|massive upside|huge upside|multi[- ]bagger|10x|100x)\b`,
  String.raw`\b(krachowi ignorowa|nie do zatrzymania|bardzo tanie|okazja zakupowa|silny popyt|przełamanie|rekordowy zysk|rekordowa sprzedaż|podniósł prognozy|podniosła prognozy|podwyższył prognozy|podwyższyła prognozy|kontrakt|umowa|partnerstwo|przejała|przejęcie|fuzja|dywidenda|skup akcji|program skupu|zatwierdzenie|aprobata|przełom)\b`,
  String.raw`[🚀📈💎🙌]`,
]);

const NEGATIVE: Signal[] = signals([
  String.raw`\b(sell|sells|selling|bearish|tumble[sd]?|drop(?:s|ped|ping)?|fall(?:s|ing)?|fell|slump(?:s|ed|ing)?|declin(?:e|es|ed|ing)|downgrade[sd]?|underperform(?:s|ed|ing)?|miss(?:es|ed)?|weak (?:results|demand|guidance|quarter|sales)|loss(?:es)?|loss[- ]making|sell[- ]off|selloff|bear market|downside|breakdown|bubble|overvalued|bankrupt(?:cy)?|lawsuit|investigation|probe|fraud|delisting|dilution|short (?:sellers?|interest)|insider selling|lowered (?:guidance|target|outlook|forecast)|cut(?:s|ting)? (?:guidance|target|dividend|forecast)|guidance cut|price target cut|recession|fears?|panic|negative|warning|weakness|headwind[s]?|pressure|under pressure|disappoint(?:s|ed|ing|ment)?)\b`,
  String.raw`\b(spadek|spadk[a-ząćęłńóśźż]*|spada|spadają|spadł|spadła|spadły|tanieje|tanieją|potan(iał|iała|ieje)|zniżk[a-ząćęłńóśźż]*|bessa|niedźwiedz[a-ząćęłńóśźż]*|korekta|wyprzedaje|sprzedaj|sprzedaż|strat[a-ząćęłńóśźż]*|obniżk[a-ząćęłńóśźż]*|obniża|obniżył|obniżyła|cięcie|ciąć|pesymizm|negatywn[a-ząćęłńóśźż]*|słabe wyniki|gorsze wyniki|rozczarowuj[a-ząćęłńóśźż]*|obniża cenę docelową|obniżył cenę docelową|obniżyła cenę docelową|rekomendacja sprzedaj|pozbywaj się|bańka|przewartościowan[a-ząćęłńóśźż]*|zagrożenie|ryzyko|problem|kłopoty|spór|pozew|śledztwo|dochodzenie|oskarżeni[a-ząćęłńóśźż]*|zwolnienia|redukcja zatrudnienia|rozwodnienie|wycofanie|opóźnienie)\b`,
  String.raw`\b(crash(?:es|ed|ing)?|plunge[sd]?|plummet(?:s|ed|ing)?|freefall|melt[- ]down|collapse[sd]?|bloodbath|catastroph(?:e|ic)|disaster|scam|tank(?:s|ed|ing)?|nosedive|capitulation|panic sell(?:ing|off)?|massive sell[- ]off|going to zero|rug ?pull|death cross|bear trap|pump and dump|sell everything|get out now|dumped|debacle|wipeout|annihilat(?:ed|ion)|short squeeze over)\b`,
  String.raw`\b(załamanie|katastrofa|panika|krach|runął|runęła|runie|tonie|freefall|wyprzedaż|plajta|upadek|zapaść|nie kupuj|uciekaj|katastrofaln[a-ząćęłńóśźż]*)\b`,
  String.raw`[📉🔻🩸]`,
]);

export interface LexiconResult {
  sentiment: number | null;
  positiveHits: number;
  negativeHits: number;
  positiveWeight: number;
  negativeWeight: number;
  method: "lexicon" | "none";
}

/**
 * Sentyment słownikowy.
 * 1 zwykłe trafienie = waga 2 → 2/6 ≈ 33% siły. Mocny sygnał = waga 4 → 67%.
 * 6+ trafień (lub 3 mocne) daje pełną siłę. Brak trafień → null (brak danych).
 */
export function scoreWithLexicon(text: string): LexiconResult {
  const clean = stripUrlsForSentiment(text);
  let positiveHits = 0;
  let negativeHits = 0;
  let positiveWeight = 0;
  let negativeWeight = 0;

  for (const signal of POSITIVE) {
    signal.regex.lastIndex = 0;
    const matches = clean.match(signal.regex);
    if (matches?.length) {
      positiveHits += matches.length;
      positiveWeight += matches.length * (signal.strong ? 4 : 2);
    }
  }
  for (const signal of NEGATIVE) {
    signal.regex.lastIndex = 0;
    const matches = clean.match(signal.regex);
    if (matches?.length) {
      negativeHits += matches.length;
      negativeWeight += matches.length * (signal.strong ? 4 : 2);
    }
  }

  if (!positiveHits && !negativeHits) {
    return { sentiment: null, positiveHits: 0, negativeHits: 0, positiveWeight: 0, negativeWeight: 0, method: "none" };
  }
  const net = positiveWeight - negativeWeight;
  return {
    sentiment: Math.round(clamp(net / 6, -1, 1) * 1000) / 1000,
    positiveHits,
    negativeHits,
    positiveWeight,
    negativeWeight,
    method: "lexicon",
  };
}

function stripUrlsForSentiment(text: string): string {
  return text.replace(/https?:\/\/\S+|www\.\S+/gi, " ").slice(0, 20000);
}

/** Dzieli tekst na zdania i klauzule — potrzebne, aby oceniać każde aktywo osobno. */
export function splitClauses(text: string): string[] {
  return stripHtml(text)
    .replace(/\r/g, "")
    .split(/\n+|(?<=[.!?])\s+|[,;]\s+|\s+(?:while|whereas|but|ale|natomiast|zaś)\s+/i)
    .map((part) => part.replace(/^[\s\-–—•*>]+|[\s]+$/g, "").trim())
    .filter(Boolean);
}

function termRegexes(asset: Pick<CatalogAsset, "symbol" | "name" | "aliases">): RegExp[] {
  const terms = new Set<string>();
  const symbol = asset.symbol.toUpperCase();
  if (symbol.length >= 2) terms.add(symbol);
  if (asset.name) terms.add(asset.name);
  for (const alias of asset.aliases ?? []) {
    if (alias.trim().length >= 3) terms.add(alias);
  }
  return [...terms].map((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\ /g, "\\s+");
    // Ticker ma być dopasowany dokładnie (wielkość liter), nazwy i aliasy bez względu na wielkość.
    const flags = /^[A-Z0-9.&+-]{1,8}$/.test(term) ? "u" : "iu";
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:['’]s)?(?![\\p{L}\\p{N}])`, flags);
  });
}

/** Wybiera tylko te zdania/klauzule, które mówią o danym aktywie. */
export function relevantFragment(text: string, asset: Pick<CatalogAsset, "symbol" | "name" | "aliases">): string {
  const clauses = splitClauses(text);
  const regexes = termRegexes(asset);
  const matched = clauses.filter((clause) => regexes.some((regex) => regex.test(clause)));
  const chosen = matched.length ? matched.join(". ") : stripHtml(text).slice(0, 1200);
  return truncate(chosen, 3000);
}

const CATALYST_WORDS =
  /\b(earnings|revenue|profit|guidance|forecast|outlook|target|price target|upgrade|downgrade|dividend|buyback|split|ceo|cfo|launch|approval|fda|contract|partnership|acquisition|merger|lawsuit|investigation|probe|layoff|results|quarter|guidance|forecast|inflation|rate cut|rate hike|tariff|sanctions|production|shipment|sales|subscribers|users|capex|buyback|offering|ipo|delisting|bankrupt|wyniki|przychody|zysk|prognoz|cel cenowy|rekomendacj|dywidend|skup akcji|split|prezes|start|premiera|zatwierdzenie|kontrakt|umowa|przejęcie|fuzja|pozew|śledztwo|zwolnienia|raport|sprzedaż|produkcja|dostawy|subskrypcj|inwestycj|capex|emisja|upadłość|inflacj|stopy procentowe|taryf|sankcj)\b/iu;

function scoreReason(clause: string): number {
  let score = 0;
  if (/\d/.test(clause)) score += 2;
  if (/(?:[$€£¥]\s?\d|\d+(?:[.,]\d+)?\s?(?:%|usd|eur|pln|zł|dolar|dollars?|billion|million|mld|mln|bilion|miliard))/iu.test(clause)) score += 3;
  if (/\b(price target|target price|cel cenowy|cena docelowa|rekomendacja|upgrade|downgrade|podnosi|obniża|raised|cut|lifted)\b/iu.test(clause)) score += 3;
  if (CATALYST_WORDS.test(clause)) score += 2;
  if (/\b(rise|rose|fall|fell|jump|jumped|drop|dropped|surge|surged|plunge|plunged|rally|rallied|rośnie|wzrosł|spadł|wzrost|spadek|szybuje|runął|tanieje|drożeje)\b/iu.test(clause)) score += 1;
  if (/\b(beat|beats|miss|misses|record|rekord|beat expectations|poniżej oczekiwań|powyżej oczekiwań)\b/iu.test(clause)) score += 1;
  return score;
}

function looksLikeQuestion(clause: string): boolean {
  if (/\?/.test(clause)) return true;
  return /^(czy|jak|dlaczego|kiedy|co|gdzie|why|how|what|when|should|is|are|can|could|will|do|does|did)\b/iu.test(clause.trim());
}

function normalizeForDedupe(clause: string): string {
  return clause.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ąćęłńóśźż]/g, "").slice(0, 120);
}

/**
 * Heurystyka powodów: punktuje zdania z liczbami, cenami, celami i katalizatorami.
 * Pomija pytania retoryczne i duplikaty. Maksymalnie 6 zdań.
 */
export function heuristicReasons(text: string, asset?: Pick<CatalogAsset, "symbol" | "name" | "aliases">, max = 6): string[] {
  const source = asset ? relevantFragment(text, asset) : stripHtml(text);
  const clauses = splitClauses(source)
    .map((c) => c.replace(/\s+/g, " ").trim())
    .filter((c) => c.length >= 24 && c.length <= 320)
    .filter((c) => !looksLikeQuestion(c))
    .filter((c) => !/https?:\/\//i.test(c));

  const seen = new Set<string>();
  const scored = clauses
    .map((clause, index) => ({ clause, index, score: scoreReason(clause) }))
    .filter((item) => item.score >= 3)
    .filter((item) => {
      const key = normalizeForDedupe(item.clause);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, max);

  return scored.map((item) => finishSentence(item.clause));
}

function finishSentence(clause: string): string {
  const clean = clause.replace(/^[\s\-–—•*>]+/, "").trim();
  return /[.!?…]$/.test(clean) ? clean : `${clean}.`;
}

export function oneLineReason(reasons: string[], text: string, asset?: Pick<CatalogAsset, "symbol" | "name" | "aliases">): string | null {
  if (reasons.length) return truncate(reasons[0], 220);
  const sentences = splitClauses(text).filter((s) => s.length > 20 && !looksLikeQuestion(s));
  if (!sentences.length) return null;
  const first = sentences.find((s) => !asset || termRegexes(asset).some((re) => re.test(s))) ?? sentences[0];
  return truncate(finishSentence(first), 220);
}

export function sentimentLabelKey(sentiment: number | null | undefined): SentimentLabelKey {
  if (sentiment === null || sentiment === undefined || Number.isNaN(sentiment)) return "sentiment.none";
  if (sentiment > 0.15) return "sentiment.positive";
  if (sentiment < -0.15) return "sentiment.negative";
  return "sentiment.neutral";
}

export function sentimentColor(sentiment: number | null | undefined): "green" | "coral" | "muted" {
  if (sentiment === null || sentiment === undefined) return "muted";
  if (sentiment > 0.15) return "green";
  if (sentiment < -0.15) return "coral";
  return "muted";
}
