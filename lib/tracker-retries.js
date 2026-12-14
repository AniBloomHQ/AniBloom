import { syncTracker } from "./nuvio-tracker.js";

export function createTrackerRetryRunner({ store, aniList, loadMappings, now = Date.now, limit = 25 }) {
  let running;
  return function run() {
    if (!store?.dueTrackerRetries || !aniList) return Promise.resolve({ processed: 0, failed: 0 });
    if (running) return running;
    running = (async () => {
      const started = now();
      const result = { processed: 0, failed: 0 };
      for (const id of await store.dueTrackerRetries(started, limit)) {
        if (now() - started > 45000) break;
        try {
          const connection = await store.getAniList(id);
          if (!connection) continue;
          if (!connection.tracker?.sync || connection.expiresAt <= now()) {
            await store.updateAniList(id, connection.revision, connection, connection.tracker?.version);
            continue;
          }
          await syncTracker(id, connection.tracker.key, store, aniList, loadMappings);
          result.processed++;
        } catch { result.failed++; }
      }
      return result;
    })().finally(() => { running = undefined; });
    return running;
  };
}
