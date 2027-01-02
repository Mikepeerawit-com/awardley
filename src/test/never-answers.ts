import { vi } from "vitest";

/**
 * A `fetch` whose first call opens and then never answers: it ends only when its signal
 * does. Every later call is answered with `answer`.
 */
export function neverAnswersFirst(answer: object): typeof globalThis.fetch {
  let calls = 0;

  return ((_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;

    if (calls > 1) return Promise.resolve(Response.json(answer));

    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
  }) as typeof globalThis.fetch;
}

/** What `sending` came to after a minute on a fake clock, or undefined if it still waits. */
export async function afterAMinute<T>(sending: () => Promise<T>): Promise<T | undefined> {
  let outcome: T | undefined;

  vi.useFakeTimers();
  // `AbortSignal.timeout` keeps time of its own, which a fake clock does not move.
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();

    setTimeout(() => controller.abort(new Error("timed out")), ms);

    return controller.signal;
  });

  try {
    void sending().then((value) => {
      outcome = value;
    });
    await vi.advanceTimersByTimeAsync(60_000);
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }

  return outcome;
}
