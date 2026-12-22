const PREFIX = "tradeinfo.cache.v1:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CacheEntry<T> {
  at: number;
  data: T;
}

export function readCache<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as CacheEntry<T>;
    if (!entry || typeof entry.at !== "number") return null;
    if (Date.now() - entry.at > MAX_AGE_MS) return null;
    return entry.data;
  } catch {
    return null;
  }
}

export function writeCache<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), data } satisfies CacheEntry<T>));
  } catch {
    // localStorage może być pełne lub zablokowane — działamy dalej bez cache.
  }
}

export class HttpError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, message: string, data: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.data = data;
  }
}

/**
 * GET z sieci z zapisem do localStorage. Gdy sieć zawiedzie, oddaje ostatnią
 * zapisaną kartę (offline). Błędy HTTP (4xx/5xx) nie są maskowane cache'em.
 */
export async function fetchJsonCached<T>(url: string, options: { cacheKey?: string | null } = {}): Promise<T> {
  const cacheKey = options.cacheKey === undefined ? url : options.cacheKey;
  try {
    const response = await fetch(url, { cache: "no-store", headers: { accept: "application/json" } });
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${response.status}`;
      throw new HttpError(response.status, message, body);
    }
    if (cacheKey) writeCache(cacheKey, body);
    return body as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (cacheKey) {
      const cached = readCache<T>(cacheKey);
      if (cached) return cached;
    }
    throw error;
  }
}
