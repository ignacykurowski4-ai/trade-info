import { createHash } from "node:crypto";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

export function truncate(text: string | null | undefined, max: number): string {
  if (!text) return "";
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function safeJsonArray(text: string | null | undefined): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "1.2K views", "34K views", "1,2 mln", "2.3M" → liczba. */
export function parseCompactNumber(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.replace(/\u00a0/g, " ").match(/(\d[\d\s.,]*)\s*(k|m|b|mln|mld|tys\.?|million|billion)?/i);
  if (!match) return null;
  let raw = match[1].trim().replace(/\s/g, "");
  // 1,234.5 lub 1.234,5 lub 1,234
  if (/,\d{3}(?:[.,]\d+)?$/.test(raw) && !/\.\d{3}/.test(raw)) {
    raw = raw.replace(/,/g, "");
  } else if (/\.\d{3},\d+$/.test(raw)) {
    raw = raw.replace(/\./g, "").replace(",", ".");
  } else {
    raw = raw.replace(/,/g, ".");
  }
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return null;
  const unit = (match[2] || "").toLowerCase();
  const factor = /^(k|tys)/.test(unit) ? 1_000 : /^(m|mln|million)/.test(unit) ? 1_000_000 : /^(b|mld|billion)/.test(unit) ? 1_000_000_000 : 1;
  return Math.round(value * factor);
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, sty: 0, stycznia: 0, januar: 0, ene: 0, enero: 0, janv: 0, janvier: 0, gen: 0, gennaio: 0, janv2: 0,
  feb: 1, february: 1, lut: 1, lutego: 1, februar: 1, febrero: 1, févr: 1, fevr: 1, février: 1, febbraio: 1, fevereiro: 1, februari: 1,
  mar: 2, march: 2, marca: 2, mrz: 2, marzec: 2, märz: 2, marzo: 2, mars: 2, março: 2, marco: 2, maart: 2,
  apr: 3, april: 3, kwi: 3, kwietnia: 3, kwiecień: 3, abril: 3, avr: 3, avril: 3, aprile: 3, april2: 3,
  may: 4, maja: 4, maj: 4, mai: 4, mayo: 4, maggio: 4, maio: 4, mei: 4,
  jun: 5, june: 5, cze: 5, czerwca: 5, juni: 5, junio: 5, juin: 5, giugno: 5, junho: 5,
  jul: 6, july: 6, lip: 6, lipca: 6, juli: 6, julio: 6, juillet: 6, luglio: 6, julho: 6,
  aug: 7, august: 7, sie: 7, sierpnia: 7, agosto: 7, août: 7, aout: 7, agost: 7,
  sep: 8, sept: 8, september: 8, wrz: 8, września: 8, wrzesnia: 8, septiembre: 8, septembre: 8, settembre: 8, setembro: 8,
  oct: 9, october: 9, paź: 9, paz: 9, października: 9, pazdziernika: 9, oktober: 9, octubre: 9, octobre: 9, ottobre: 9, outubro: 9,
  nov: 10, november: 10, lis: 10, listopada: 10, noviembre: 10, novembre: 10, novembro: 10,
  dec: 11, december: 11, gru: 11, grudnia: 11, dezember: 11, diciembre: 11, décembre: 11, decembre: 11, dicembre: 11, dezembro: 11,
};

function monthFromName(name: string): number | undefined {
  const key = name.toLowerCase().replace(/\./g, "").replace(/[^a-ząćęłńóśźż]/g, "");
  return MONTHS[key] ?? MONTHS[key.slice(0, 3)];
}

/** Parsuje daty publikacji z YouTube, TikTok, RSS i opisów względnych. */
export function parsePublishedDate(input: string | null | undefined, now = new Date()): Date | null {
  if (!input) return null;
  const text = input.replace(/\u00a0/g, " ").trim();
  if (!text) return null;

  // ISO 8601 / RFC 822 (RSS)
  const direct = new Date(text);
  if (!Number.isNaN(direct.getTime()) && /\d{4}/.test(text) && /[-:]/.test(text)) return direct;

  const lower = text.toLowerCase();

  // "2 months ago", "Streamed live on Nov 17, 2026", "Premiered 3 days ago"
  const relative = lower.match(
    /(\d+|an?|one)\s*(seconds?|secs?|s|minutes?|mins?|min|months?|mos?|mo|hours?|hrs?|hr|h|days?|d|weeks?|wks?|wk|w|years?|yrs?|yr|y|sekund[a-ząćęłńóśźż]*|minut[a-ząćęłńóśźż]*|godzin[a-ząćęłńóśźż]*|dzień|dzien|dni|tydzień|tydzien|tygodni[a-ząćęłńóśźż]*|miesi[aąę]c[a-ząćęłńóśźż]*|miesi[eę]cy|rok|lata|lat)\s+ago/,
  );
  if (relative) {
    const amount = /^\d+$/.test(relative[1]) ? Number(relative[1]) : 1;
    const unit = relative[2];
    const date = new Date(now);
    if (/^(s|sec|second)|^sekund/.test(unit)) date.setSeconds(date.getSeconds() - amount);
    else if (/^(m|min|minute)|^minut/.test(unit)) date.setMinutes(date.getMinutes() - amount);
    else if (/^(h|hr|hour)|^godzin/.test(unit)) date.setHours(date.getHours() - amount);
    else if (/^(d|day)|^dzień|^dzien|^dni/.test(unit)) date.setDate(date.getDate() - amount);
    else if (/^(w|wk|week)|^tydzień|^tydzien|^tygodni/.test(unit)) date.setDate(date.getDate() - amount * 7);
    else if (/^(mo|month)|^miesi/.test(unit)) date.setMonth(date.getMonth() - amount);
    else date.setFullYear(date.getFullYear() - amount);
    return date;
  }
  if (/\b(yesterday|wczoraj)\b/.test(lower)) {
    const date = new Date(now);
    date.setDate(date.getDate() - 1);
    return date;
  }
  if (/\b(today|dzisiaj|just now|teraz)\b|\d+\s*(h|godz\.?|m|min)\s+ago\b/.test(lower)) {
    const hours = lower.match(/(\d+)\s*h\b/);
    const minutes = lower.match(/(\d+)\s*m\b/);
    const date = new Date(now);
    if (hours) date.setHours(date.getHours() - Number(hours[1]));
    if (minutes) date.setMinutes(date.getMinutes() - Number(minutes[1]));
    return date;
  }

  // "Nov 17, 2026", "17 lis 2026", "17.11.2026", "2026-11-17"
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12));
  const dmy = text.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/);
  if (dmy) return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 12));
  const named = text.match(/\b([A-Za-zÀ-žąćęłńóśźż]{3,12}\.?)\s+(\d{1,2}),?\s+(20\d{2})\b/);
  if (named) {
    const month = monthFromName(named[1]);
    if (month !== undefined) return new Date(Date.UTC(Number(named[3]), month, Number(named[2]), 12));
  }
  const namedDayFirst = text.match(/\b(\d{1,2})\s+([A-Za-zÀ-žąćęłńóśźż]{3,12})\.?\s+(20\d{2})\b/);
  if (namedDayFirst) {
    const month = monthFromName(namedDayFirst[2]);
    if (month !== undefined) return new Date(Date.UTC(Number(namedDayFirst[3]), month, Number(namedDayFirst[1]), 12));
  }
  const monthYear = text.match(/\b([A-Za-z]{3,12})\.?\s+(20\d{2})\b/);
  if (monthYear) {
    const month = monthFromName(monthYear[1]);
    if (month !== undefined) return new Date(Date.UTC(Number(monthYear[2]), month, 15, 12));
  }
  return null;
}

/** Data z YouTube "2 months ago" ustawiona względem teraz. */
export function dateKeyDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dateKeyMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}
