import { errorJson, json } from "@/lib/api";
import { isLang, LANGS } from "@/lib/language";
import { getCreators } from "@/lib/queries";
import type { Lang } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const raw = (url.searchParams.get("lang") ?? "en").toLowerCase();
    const lang: Lang = isLang(raw) ? raw : "en";
    const creators = await getCreators(lang);
    return json({ lang, languages: LANGS, creators });
  } catch (error) {
    return errorJson("creators_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
