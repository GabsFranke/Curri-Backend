const tails = new Map<string, Promise<unknown>>();

/**
 * Runs `run` after every earlier call with the same key has settled, so a
 * read-modify-write on one user's profile cannot interleave with another.
 * Deep Agents runs one step's tool calls in parallel; without this, two
 * calls that read the same draft both write from the old copy and one update
 * is lost. A failed call does not block the ones queued behind it.
 */
export function serializePerKey<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const result = previous.then(run);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return result;
}
