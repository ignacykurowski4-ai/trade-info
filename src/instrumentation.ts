export async function register() {
  // Harmonogram działa tylko w procesie serwera Node.js, nigdy podczas builda.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.SCHEDULER_DISABLED === "1") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
