/**
 * Read requests are retried briefly when the network or the edge hiccups. A tab or home-screen app that sat idle
 * often fails its first request after waking ("Load failed", "Failed to fetch"), and that showed up as
 * "Could not refresh the message list". Writes are never retried: they may have reached the server.
 */
export const READ_RETRY_DELAYS_MS = [400, 1200] as const;

const RETRYABLE_STATUSES = new Set([502, 503, 504]);

export function isRetryableRead(input: RequestInfo | URL, init: { method?: string; body?: unknown } = {}): boolean {
	const method = (init.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
	return (method === "GET" || method === "HEAD") && init.body == null;
}

export function isRetryableStatus(status: number): boolean {
	return RETRYABLE_STATUSES.has(status);
}

/** A fetch that never got a response (offline, connection reset). An abort is the caller's choice, not a failure. */
export function isNetworkFailure(error: unknown): boolean {
	if (error instanceof DOMException && error.name === "AbortError") return false;
	return error instanceof TypeError;
}

export async function fetchWithReadRetry(
	run: () => Promise<Response>,
	signal: AbortSignal | null | undefined,
	wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Response> {
	for (let attempt = 0; ; attempt++) {
		const delay = READ_RETRY_DELAYS_MS[attempt];
		try {
			const response = await run();
			if (delay === undefined || !isRetryableStatus(response.status) || signal?.aborted) return response;
		} catch (error) {
			if (delay === undefined || !isNetworkFailure(error) || signal?.aborted) throw error;
		}
		await wait(delay);
		if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
	}
}
