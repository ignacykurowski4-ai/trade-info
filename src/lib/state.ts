export interface SchedulerState {
  startedAt: string | null;
  scanRunning: boolean;
  fillRunning: boolean;
  channelRefreshRunning: boolean;
  backfillRunning: boolean;
  lastScan: {
    at: string;
    added: number;
    durationMs: number;
    errors: number;
    assets: number;
  } | null;
  lastFill: {
    at: string;
    updatedMaterials: number;
    sentiments: number;
    dates: number;
    durationMs: number;
  } | null;
  lastChannelRefresh: {
    at: string;
    creators: number;
    added: number;
    videos: number;
    durationMs: number;
  } | null;
  lastBackfill: {
    at: string;
    symbols: string[];
    added: number;
    durationMs: number;
  } | null;
  lastError: string | null;
  schedulerEnabled: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __tradeInfoSchedulerState: SchedulerState | undefined;
  // eslint-disable-next-line no-var
  var __tradeInfoSchedulerStarted: boolean | undefined;
}

export function getSchedulerState(): SchedulerState {
  if (!globalThis.__tradeInfoSchedulerState) {
    globalThis.__tradeInfoSchedulerState = {
      startedAt: null,
      scanRunning: false,
      fillRunning: false,
      channelRefreshRunning: false,
      backfillRunning: false,
      lastScan: null,
      lastFill: null,
      lastChannelRefresh: null,
      lastBackfill: null,
      lastError: null,
      schedulerEnabled: false,
    };
  }
  return globalThis.__tradeInfoSchedulerState;
}
