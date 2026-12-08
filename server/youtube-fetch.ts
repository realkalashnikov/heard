// Carry Bun's fetch extensions when present; Node only needs the callable API.
export const fetchForYouTube = Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
	const timeout = AbortSignal.timeout(12_000);
	const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined);
	return fetch(input, { ...init, signal: caller ? AbortSignal.any([caller, timeout]) : timeout });
}, fetch);
