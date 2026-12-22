import {
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const assets = pgTable("assets", {
  symbol: text("symbol").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("other"),
  market: text("market").notNull().default("other"),
  yahooSymbol: text("yahoo_symbol"),
  coingeckoId: text("coingecko_id"),
  price: doublePrecision("price"),
  change24h: doublePrecision("change_24h"),
  priceUpdatedAt: timestamp("price_updated_at", { withTimezone: true }),
  lastScanAt: timestamp("last_scan_at", { withTimezone: true }),
});

export const materials = pgTable(
  "materials",
  {
    id: serial("id").primaryKey(),
    assetSymbol: text("asset_symbol").notNull(),
    platform: text("platform").notNull(),
    url: text("url").notNull(),
    title: text("title"),
    author: text("author"),
    authorUrl: text("author_url"),
    description: text("description"),
    sentiment: doublePrecision("sentiment"),
    sentimentMethod: text("sentiment_method").notNull().default("none"),
    reason: text("reason"),
    reasons: text("reasons"),
    engagement: integer("engagement"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("materials_url_asset_idx").on(table.url, table.assetSymbol)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type AssetRow = typeof assets.$inferSelect;
export type MaterialRow = typeof materials.$inferSelect;
export type NewMaterial = typeof materials.$inferInsert;
