import { waitUntil } from "@vercel/functions";

// Work that runs after the response is sent, such as webhook deliveries.
// On Vercel, waitUntil keeps the function alive until the work finishes;
// elsewhere it does nothing and the promise just runs.
const pending = new Set<Promise<unknown>>();

export function runInBackground(task: () => Promise<unknown>) {
  const promise: Promise<unknown> = task()
    .catch((err) => console.error("Background task failed:", err))
    .finally(() => pending.delete(promise));
  pending.add(promise);
  waitUntil(promise);
}

/** Waits for every background task, including ones started while waiting. Used by tests. */
export async function flushBackground() {
  while (pending.size) await Promise.all([...pending]);
}
