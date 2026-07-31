/**
 * Bounded-parallelism map.
 *
 * Every stage of the lead pipeline is the same shape — a list of items, each
 * needing a slow network call — and all of them are unusable done one at a time
 * (40 sites at 5s each is three minutes of spinner) and antisocial done all at
 * once. This is the one knob they share.
 */

/**
 * Runs `worker` over `items` with a fixed number of parallel slots, preserving
 * input order in the results.
 *
 * A rejection from `worker` rejects the whole call, so workers that need to
 * survive individual failures should catch and return a result value instead.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index], index);
      }
    },
  );

  await Promise.all(runners);
  return results;
}
