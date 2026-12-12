// Ordering and outcome helpers for writes made straight from the browser.

export type Outcome = { error: { message: string } | null };

/**
 * Named FIFO queues. Tasks in one queue run one at a time, in the order they
 * were queued, whether earlier ones succeed or fail; different queues run side
 * by side. The list screen uses one queue per rig, so an edit made right after
 * quick add can't reach the server before the rig's insert does.
 */
export function createQueues() {
  const tails = new Map<string, Promise<unknown>>();

  return function run<T>(queue: string, task: () => PromiseLike<T> | T): Promise<T> {
    const previous = tails.get(queue) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(queue, tail);
    void tail.then(() => {
      if (tails.get(queue) === tail) tails.delete(queue); // idle: forget it
    });
    return result;
  };
}

/** Turns a thrown error into an Outcome, so callers only check `error`. */
export async function settle(run: () => PromiseLike<Outcome>): Promise<Outcome> {
  try {
    return await run();
  } catch (err) {
    return { error: { message: err instanceof Error ? err.message : String(err) } };
  }
}

/** Runs writes in order and returns the first error, as one save. */
export async function sequence(...steps: (() => PromiseLike<Outcome>)[]): Promise<Outcome> {
  for (const step of steps) {
    const { error } = await step();
    if (error) return { error };
  }
  return { error: null };
}

/**
 * An UPDATE or DELETE that matches no rows isn't an error to Postgres, so a
 * write to a row that isn't there (yet, or any more) would vanish silently.
 * Pass the query with `.select("id")` and this makes "no rows" a failure.
 */
export async function expectRow(
  query: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<Outcome> {
  const { data, error } = await query;
  if (error) return { error };
  if (!data || data.length === 0) return { error: { message: "Not saved: that item isn't on the server." } };
  return { error: null };
}
