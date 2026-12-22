import { deleteSetting } from "@/db";
import { checkToken, errorJson, json, readJsonBody } from "@/lib/api";
import { getAiStatus, saveSharedAnthropicKey } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function settingsPayload() {
  const ai = await getAiStatus();
  return { ...ai, adminConfigured: Boolean(process.env.ADMIN_TOKEN?.trim()) };
}

/** GET: status AI i zamaskowany podgląd wspólnego klucza. Klucz nigdy nie wraca w całości. */
export async function GET() {
  try {
    return json(await settingsPayload());
  } catch (error) {
    return errorJson("settings_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}

/** POST: ustawienie wspólnego klucza Anthropic. Tylko z nagłówkiem x-admin-token. */
export async function POST(request: Request) {
  const auth = checkToken(request, "ADMIN_TOKEN");
  if (!auth.configured) return errorJson("admin_not_configured", 503);
  if (!auth.ok) return errorJson("unauthorized", 401);

  const body = await readJsonBody<{
    shared_anthropic_key?: unknown;
    sharedAnthropicKey?: unknown;
    anthropic_key?: unknown;
    anthropicKey?: unknown;
    key?: unknown;
  }>(request);
  const keyRaw = [body?.shared_anthropic_key, body?.sharedAnthropicKey, body?.anthropic_key, body?.anthropicKey, body?.key].find(
    (value) => typeof value === "string",
  );
  const key = typeof keyRaw === "string" ? keyRaw.trim() : "";
  if (key.length < 20 || key.length > 400) return errorJson("invalid_key", 400);
  if (/\s/.test(key)) return errorJson("invalid_key", 400);

  try {
    await saveSharedAnthropicKey(key);
    return json({ ok: true, ...(await settingsPayload()) });
  } catch (error) {
    return errorJson("settings_save_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}

/** DELETE: usunięcie wspólnego klucza. Tylko z nagłówkiem x-admin-token. */
export async function DELETE(request: Request) {
  const auth = checkToken(request, "ADMIN_TOKEN");
  if (!auth.configured) return errorJson("admin_not_configured", 503);
  if (!auth.ok) return errorJson("unauthorized", 401);
  try {
    await deleteSetting("shared_anthropic_key");
    return json({ ok: true, ...(await settingsPayload()) });
  } catch (error) {
    return errorJson("settings_delete_failed", 500, { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}
