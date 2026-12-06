import axios from 'axios';

export function isTransientAxiosError(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  if (!err.response) return true;
  const status = err.response.status;
  return status === 429 || status >= 500;
}

export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number
): Promise<{ result: T; retries: number }> {
  let attempt = 0;
  while (true) {
    try {
      const result = await fn();
      return { result, retries: attempt };
    } catch (err) {
      if (attempt >= maxRetries || !isTransientAxiosError(err)) {
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
          retryCount: attempt,
        });
      }
      const backoffMs = 250 * Math.pow(2, attempt);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}
