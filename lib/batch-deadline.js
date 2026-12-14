import { AsyncLocalStorage } from "node:async_hooks";
const operations = new AsyncLocalStorage();
export function remainingBatchTime() { return Math.max(0, (operations.getStore() ?? Infinity) - Date.now()); }
export function withBatchDeadline(task, timeoutMs = 55000) {
  return operations.run(Date.now() + timeoutMs, task);
}
export function checkBatchDeadline() {
  const deadline = operations.getStore();
  if (deadline && Date.now() >= deadline) throw new Error("Batch preview exceeded its time budget. No remaining changes were applied.");
}
export function batchRequestSignal(timeoutMs) {
  checkBatchDeadline();
  const deadline = operations.getStore();
  return AbortSignal.timeout(deadline ? Math.max(1, Math.min(timeoutMs, deadline - Date.now())) : timeoutMs);
}
