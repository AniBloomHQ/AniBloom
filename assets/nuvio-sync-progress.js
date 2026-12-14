export function batchApplyProgress(plan, { phase = "idle", error = "", pausing = false } = {}) {
  const total = plan.rows.length;
  const applied = Math.min(total, Math.max(0, plan.next));
  const complete = (total > 0 || phase === "complete") && applied === total && phase !== "error";
  const percent = total ? Math.floor(applied / total * 100) : complete ? 100 : 0;
  const count = `${applied} of ${total} changes verified · ${percent}%`;
  const skipped = plan.skippedCount ? `${plan.skippedCount} items skipped. Review their reasons below.` : "No items skipped.";
  if (phase === "error") return { total, applied, percent, count, kind: "error", title: "Sync stopped",
    message: `${error} Verified changes are saved.${/fresh preview/i.test(error) ? "" : " Create a fresh preview before continuing."}`, visible: true, complete: false };
  if (complete) return { total, applied, percent, count, kind: "complete",
    title: plan.skippedCount ? "Sync complete with skipped items" : "Sync complete",
    message: `${total ? `${applied} ${applied === 1 ? "change" : "changes"} applied and verified.` : "No verified changes remain to apply. Applied changes are preserved."} ${skipped}${plan.direction === "anilist-to-nuvio"
      ? " Refresh or reopen Nuvio, then open series details to update Watched badges." : " Your AniList progress is up to date for these changes."}`,
    visible: true, complete: true };
  if (phase === "applying") return { total, applied, percent, count, kind: "applying",
    title: pausing ? "Pausing after the current change…" : "Applying changes…",
    message: `${plan.rows[applied]?.title || "Anime"} · change ${applied + 1} of ${total}. Keep this page open.`, visible: true, complete: false };
  return { total, applied, percent, count, kind: "paused", title: "Sync paused",
    message: "Verified changes are saved. Resume applying while this preview is valid.", visible: phase === "paused" || applied > 0, complete: false };
}
