import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { PGlite } from "@electric-sql/pglite";
import * as schema from "./schema";
import { assets, settings } from "./schema";
import { CATALOG } from "@/lib/catalog";

export type Db = PgDatabase<never, typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoDbPromise: Promise<Db> | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoDbClient: unknown;
}

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS assets (
    symbol text PRIMARY KEY,
    name text NOT NULL,
    kind text NOT NULL DEFAULT 'other',
    market text NOT NULL DEFAULT 'other',
    yahoo_symbol text,
    coingecko_id text,
    price double precision,
    change_24h double precision,
    price_updated_at timestamptz,
    last_scan_at timestamptz
  )`,
  `CREATE TABLE IF NOT EXISTS materials (
    id serial PRIMARY KEY,
    asset_symbol text NOT NULL,
    platform text NOT NULL,
    url text NOT NULL,
    title text,
    author text,
    author_url text,
    description text,
    sentiment double precision,
    sentiment_method text NOT NULL DEFAULT 'none',
    reason text,
    reasons text,
    engagement integer,
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS materials_url_asset_idx ON materials (url, asset_symbol)`,
  `CREATE INDEX IF NOT EXISTS materials_asset_idx ON materials (asset_symbol)`,
  `CREATE INDEX IF NOT EXISTS materials_author_idx ON materials (author)`,
  `CREATE INDEX IF NOT EXISTS materials_published_idx ON materials (published_at)`,
  `CREATE TABLE IF NOT EXISTS settings (
    key text PRIMARY KEY,
    value text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
];

async function createDb(): Promise<Db> {
  const url = process.env.DATABASE_URL?.trim();
  let db: Db;

  if (url) {
    const client = postgres(url, {
      max: 5,
      prepare: false,
      connect_timeout: 15,
      idle_timeout: 20,
      ssl: /sslmode=require|neon\.tech|supabase\.co|render\.com|railway\.app/i.test(url) ? "require" : undefined,
    });
    db = drizzlePostgres(client, { schema }) as unknown as Db;
    globalThis.__tradeInfoDbClient = client;
  } else {
    // Lokalny PostgreSQL w WebAssembly. Działa bez zewnętrznej bazy i bez DOCKERA.
    // Dane trafiają do .data/pglite. W produkcji ustaw DATABASE_URL.
    const dataDir = process.env.PGLITE_DIR || path.join(process.cwd(), ".data", "pglite");
    fs.mkdirSync(dataDir, { recursive: true });
    const client = new PGlite(dataDir);
    await client.waitReady;
    db = drizzlePglite(client, { schema }) as unknown as Db;
    globalThis.__tradeInfoDbClient = client;
  }

  for (const statement of CREATE_STATEMENTS) {
    await db.execute(sql.raw(statement));
  }

  // Katalog aktywów jest zawsze obecny. Aktywa dynamiczne dodajemy później.
  await db
    .insert(assets)
    .values(
      CATALOG.map((a) => ({
        symbol: a.symbol,
        name: a.name,
        kind: a.kind,
        market: a.market,
        yahooSymbol: a.yahooSymbol ?? null,
        coingeckoId: a.coingeckoId ?? null,
      })),
    )
    .onConflictDoNothing();

  return db;
}

export async function getDb(): Promise<Db> {
  if (!globalThis.__tradeInfoDbPromise) {
    globalThis.__tradeInfoDbPromise = createDb().catch((error) => {
      globalThis.__tradeInfoDbPromise = undefined;
      throw error;
    });
  }
  return globalThis.__tradeInfoDbPromise;
}

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select().from(settings).where(sql`${settings.key} = ${key}`).limit(1);
  return rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db
    .insert(settings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: new Date() },
    });
}

export async function deleteSetting(key: string): Promise<void> {
  const db = await getDb();
  await db.delete(settings).where(sql`${settings.key} = ${key}`);
}
