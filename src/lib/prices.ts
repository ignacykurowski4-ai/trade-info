import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { assets, type AssetRow } from "@/db/schema";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PRICE_TTL_MS = 5 * 60 * 1000;
const FAILURE_COOLDOWN_MS = 2 * 60 * 1000;

export interface DailyPoint {
  date: string;
  ts: number;
  close: number;
}

interface PriceQuote {
  price: number;
  change24h: number | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoPriceRefresh: Promise<void> | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoPriceFailures: Map<string, number> | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoHistoryCache: Map<string, { at: number; points: DailyPoint[] }> | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoHistoryInflight: Map<string, Promise<DailyPoint[]>> | undefined;
}

function failureMap(): Map<string, number> {
  if (!globalThis.__tradeInfoPriceFailures) globalThis.__tradeInfoPriceFailures = new Map();
  return globalThis.__tradeInfoPriceFailures;
}

function historyCache(): Map<string, { at: number; points: DailyPoint[] }> {
  if (!globalThis.__tradeInfoHistoryCache) globalThis.__tradeInfoHistoryCache = new Map();
  return globalThis.__tradeInfoHistoryCache;
}

function inflightHistory(): Map<string, Promise<DailyPoint[]>> {
  if (!globalThis.__tradeInfoHistoryInflight) globalThis.__tradeInfoHistoryInflight = new Map();
  return globalThis.__tradeInfoHistoryInflight;
}

async function fetchJson<T>(url: string, timeoutMs = 9000): Promise<T | null> {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/json,text/plain,*/*" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: { regularMarketPrice?: number; chartPreviousClose?: number; previousClose?: number };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
    error?: unknown;
  };
}

export async function fetchYahooQuote(yahooSymbol: string): Promise<PriceQuote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=5d&interval=1d`;
  let data = await fetchJson<YahooChartResponse>(url, 8000);
  if (!data?.chart?.result?.length) {
    data = await fetchJson<YahooChartResponse>(
      `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=5d&interval=1d`,
      8000,
    );
  }
  const result = data?.chart?.result?.[0];
  if (!result) return null;

  const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const metaPrice = result.meta?.regularMarketPrice;
  const price = typeof metaPrice === "number" && Number.isFinite(metaPrice) ? metaPrice : closes.at(-1);
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;

  let previous: number | undefined;
  if (closes.length >= 2) previous = closes[closes.length - 2];
  if (previous === undefined) previous = result.meta?.previousClose ?? result.meta?.chartPreviousClose;
  const change24h =
    typeof previous === "number" && previous > 0 && Number.isFinite(previous) ? ((price - previous) / previous) * 100 : null;
  return { price, change24h };
}

interface CoinGeckoSimpleResponse {
  [id: string]: { usd?: number; usd_24h_change?: number };
}

async function fetchCoinGeckoQuotes(assetsList: AssetRow[]): Promise<Map<string, PriceQuote>> {
  const out = new Map<string, PriceQuote>();
  const ids = [...new Set(assetsList.map((a) => a.coingeckoId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return out;
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids.join(","))}&vs_currencies=usd&include_24hr_change=true`;
  const data = await fetchJson<CoinGeckoSimpleResponse>(url, 9000);
  if (!data) return out;
  for (const asset of assetsList) {
    const id = asset.coingeckoId;
    if (!id) continue;
    const entry = data[id];
    if (entry && typeof entry.usd === "number" && Number.isFinite(entry.usd)) {
      out.set(asset.symbol, {
        price: entry.usd,
        change24h: typeof entry.usd_24h_change === "number" ? entry.usd_24h_change : null,
      });
    }
  }
  return out;
}

async function refreshAll(force: boolean): Promise<void> {
  const db = await getDb();
  const all = await db.select().from(assets);
  const now = Date.now();
  const failures = failureMap();
  const stale = all.filter((asset) => {
    if (!asset.yahooSymbol && !asset.coingeckoId) return false;
    if (asset.symbol === "SPL") return false;
    if (!force && asset.priceUpdatedAt) {
      const updated = new Date(asset.priceUpdatedAt).getTime();
      if (now - updated < PRICE_TTL_MS) return false;
    }
    const failedAt = failures.get(asset.symbol) ?? 0;
    return force || now - failedAt > FAILURE_COOLDOWN_MS;
  });
  if (!stale.length) return;

  const cryptoAssets = stale.filter((a) => a.coingeckoId);
  const yahooAssets = stale.filter((a) => a.yahooSymbol && !a.coingeckoId);

  // Krypto: jedno zapytanie CoinGecko dla wszystkich.
  const cryptoQuotes = await fetchCoinGeckoQuotes(cryptoAssets);
  const cryptoUpdated = new Map<string, PriceQuote>();
  for (const asset of cryptoAssets) {
    const quote = cryptoQuotes.get(asset.symbol);
    if (quote) cryptoUpdated.set(asset.symbol, quote);
    else failures.set(asset.symbol, Date.now());
  }

  // Akcje, indeksy i surowce: Yahoo v8/finance/chart, z ograniczoną równoległością.
  const yahooUpdated = new Map<string, PriceQuote>();
  await mapLimit(yahooAssets, 6, async (asset) => {
    const quote = await fetchYahooQuote(asset.yahooSymbol!);
    if (quote) yahooUpdated.set(asset.symbol, quote);
    else failures.set(asset.symbol, Date.now());
  });

  const timestamp = new Date();
  for (const [symbol, quote] of [...cryptoUpdated, ...yahooUpdated]) {
    await db
      .update(assets)
      .set({
        price: quote.price,
        change24h: quote.change24h,
        priceUpdatedAt: timestamp,
      })
      .where(eq(assets.symbol, symbol));
    failures.delete(symbol);
  }
}

/**
 * Odświeża przeterminowane ceny (TTL 5 min). Zwraca po waitMs, a reszta
 * pobierania może dokończyć się w tle. Brak danych nie nadpisuje starych cen.
 */
export async function refreshPrices(options: { force?: boolean; waitMs?: number } = {}): Promise<void> {
  const force = Boolean(options.force);
  if (!globalThis.__tradeInfoPriceRefresh) {
    globalThis.__tradeInfoPriceRefresh = refreshAll(force)
      .catch(() => undefined)
      .finally(() => {
        globalThis.__tradeInfoPriceRefresh = undefined;
      });
  }
  const waitMs = options.waitMs ?? 0;
  if (waitMs <= 0) return;
  await Promise.race([
    globalThis.__tradeInfoPriceRefresh,
    new Promise<void>((resolve) => setTimeout(resolve, waitMs)),
  ]);
}

interface YahooHistoryResponse {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
}

async function fetchYahooHistory(yahooSymbol: string, range: string, interval: string): Promise<DailyPoint[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  let data = await fetchJson<YahooHistoryResponse>(url, 12_000);
  if (!data?.chart?.result?.length) {
    data = await fetchJson<YahooHistoryResponse>(
      `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`,
      12_000,
    );
  }
  const result = data?.chart?.result?.[0];
  if (!result?.timestamp?.length) return [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const points: DailyPoint[] = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const close = closes[i];
    if (typeof close !== "number" || !Number.isFinite(close)) continue;
    const ts = result.timestamp[i] * 1000;
    points.push({ date: new Date(ts).toISOString().slice(0, 10), ts, close });
  }
  return points.sort((a, b) => a.ts - b.ts);
}

interface CoinGeckoChartResponse {
  prices?: Array<[number, number]>;
}

async function fetchCoinGeckoHistory(coingeckoId: string, days: number): Promise<DailyPoint[]> {
  const url = `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(coingeckoId)}/market_chart?vs_currency=usd&days=${days}`;
  const data = await fetchJson<CoinGeckoChartResponse>(url, 12_000);
  if (!data?.prices?.length) return [];
  // Dla długich okresów CoinGecko zwraca punkty dzienne. Dla krótkich agregujemy do dnia (ostatnia cena dnia).
  const byDay = new Map<string, DailyPoint>();
  for (const [ms, price] of data.prices) {
    if (typeof price !== "number" || !Number.isFinite(price)) continue;
    const date = new Date(ms).toISOString().slice(0, 10);
    byDay.set(date, { date, ts: ms, close: price });
  }
  return [...byDay.values()].sort((a, b) => a.ts - b.ts);
}

/**
 * Historia dzienna do backtestu (1 rok) lub wykresu. Cache 1 h.
 * range: "1y" dla backtestu, "3mo" dla wykresu.
 */
export async function getDailyHistory(asset: Pick<AssetRow, "symbol" | "yahooSymbol" | "coingeckoId">, range: "1y" | "3mo" | "1mo" = "1y"): Promise<DailyPoint[]> {
  const key = `${asset.symbol}:${range}`;
  const cache = historyCache();
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 60 * 60 * 1000) return cached.points;

  const inflight = inflightHistory();
  const existing = inflight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    let points: DailyPoint[] = [];
    if (asset.coingeckoId) {
      const days = range === "1y" ? 365 : range === "3mo" ? 90 : 30;
      points = await fetchCoinGeckoHistory(asset.coingeckoId, days);
    } else if (asset.yahooSymbol) {
      points = await fetchYahooHistory(asset.yahooSymbol, range, "1d");
    }
    // Puste wyniki też cache'ujemy krócej (10 min), żeby nie dobijać zablokowanego źródła.
    if (points.length) cache.set(key, { at: Date.now(), points });
    else cache.set(key, { at: Date.now() - 50 * 60 * 1000, points });
    return points;
  })().finally(() => inflight.delete(key));

  inflight.set(key, promise);
  return promise;
}

export function clearPriceCaches(): void {
  historyCache().clear();
  failureMap().clear();
}
