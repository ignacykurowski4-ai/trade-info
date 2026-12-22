import { backfillAssets, type BackfillSummary } from "./backfill";
import { fillGaps } from "./fill";
import { refreshKnownChannels, scanAllAssets } from "./scan";
import { getSchedulerState } from "./state";
import { errorMessage } from "./util";

const THIRTY_MINUTES = 30 * 60 * 1000;
const TWO_HOURS = 2 * 60 * 60 * 1000;

/** Skan wszystkich aktywów. */
export async function runScanTask(): Promise<void> {
  const state = getSchedulerState();
  if (state.scanRunning) return;
  state.scanRunning = true;
  try {
    const summary = await scanAllAssets();
    state.lastScan = {
      at: summary.finishedAt,
      added: summary.added,
      durationMs: summary.durationMs,
      errors: summary.errors.length,
      assets: summary.assets,
    };
  } catch (error) {
    state.lastError = `scan: ${errorMessage(error)}`;
  } finally {
    state.scanRunning = false;
  }
}

/** Wolne uzupełnianie luk (sentyment, wyświetlenia, daty). */
export async function runFillTask(youtubeLimit = 6): Promise<void> {
  const state = getSchedulerState();
  if (state.fillRunning) return;
  state.fillRunning = true;
  try {
    const summary = await fillGaps({ youtubeLimit });
    state.lastFill = {
      at: new Date().toISOString(),
      updatedMaterials: summary.updatedMaterials,
      sentiments: summary.sentiments,
      dates: summary.dates,
      durationMs: summary.durationMs,
    };
  } catch (error) {
    state.lastError = `fill: ${errorMessage(error)}`;
  } finally {
    state.fillRunning = false;
  }
}

/** Odświeżenie kanałów 40 najbardziej aktywnych twórców YouTube. */
export async function runChannelRefreshTask(): Promise<void> {
  const state = getSchedulerState();
  if (state.channelRefreshRunning) return;
  state.channelRefreshRunning = true;
  try {
    const summary = await refreshKnownChannels(40);
    state.lastChannelRefresh = {
      at: summary.finishedAt,
      creators: summary.creators,
      added: summary.added,
      videos: summary.videos,
      durationMs: summary.durationMs,
    };
  } catch (error) {
    state.lastError = `channels: ${errorMessage(error)}`;
  } finally {
    state.channelRefreshRunning = false;
  }
}

/** Backfill wywołany ręcznie lub automatycznie dla nowego aktywa. */
export async function runBackfillTask(symbols?: string[]): Promise<BackfillSummary | null> {
  const state = getSchedulerState();
  if (state.backfillRunning) return null;
  state.backfillRunning = true;
  try {
    const summary = await backfillAssets(symbols);
    state.lastBackfill = {
      at: summary.finishedAt,
      symbols: summary.symbols,
      added: summary.added,
      durationMs: summary.durationMs,
    };
    return summary;
  } catch (error) {
    state.lastError = `backfill: ${errorMessage(error)}`;
    return null;
  } finally {
    state.backfillRunning = false;
  }
}

/**
 * Harmonogram działa w procesie serwera (src/instrumentation.ts):
 * - co 30 minut: skan wszystkich aktywów + wolne uzupełnianie dat,
 * - co 2 godziny: odświeżenie kanałów znanych twórców YouTube.
 * Timery są unref'owane, żeby nie blokowały zamknięcia procesu.
 */
export function startScheduler(): void {
  if (process.env.SCHEDULER_DISABLED === "1") return;
  if (globalThis.__tradeInfoSchedulerStarted) return;
  globalThis.__tradeInfoSchedulerStarted = true;

  const state = getSchedulerState();
  state.startedAt = new Date().toISOString();
  state.schedulerEnabled = true;

  const initialScan = setTimeout(() => {
    void runScanTask();
  }, 12_000);
  initialScan.unref?.();

  const initialFill = setTimeout(() => {
    void runFillTask(6);
  }, 75_000);
  initialFill.unref?.();

  const scanTimer = setInterval(() => {
    void runScanTask();
    // Przy każdym skanie dokładamy kilka brakujących dat (limit YouTube).
    setTimeout(() => void runFillTask(6), 30_000).unref?.();
  }, THIRTY_MINUTES);
  scanTimer.unref?.();

  const fillTimer = setInterval(() => {
    void runFillTask(6);
  }, THIRTY_MINUTES + 10 * 60 * 1000);
  fillTimer.unref?.();

  const channelTimer = setInterval(() => {
    void runChannelRefreshTask();
  }, TWO_HOURS);
  channelTimer.unref?.();
}
