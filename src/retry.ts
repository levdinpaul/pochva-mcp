/**
 * Повтор запроса к ядру при 429/503 (prompt-9916). Ядро режет частоту (apiroute: N/мин на инструмент)
 * и отвечает 429 с Retry-After; прокси при перезапуске ядра отдаёт 503. Один план из надиктовки — это
 * десятки вызовов подряд, и без повтора модель получала ошибку посреди планирования.
 *
 *  - не больше MAX_ATTEMPTS попыток всего (первая + 3 повтора);
 *  - пауза = max(Retry-After, BASE·2^n) + случайный джиттер — клиенты не долбят синхронно;
 *  - Retry-After больше MAX_WAIT_MS — не ждём, отдаём 429 сразу (ждать минуту внутри вызова хуже честной ошибки);
 *  - создание идемпотентно на стороне ядра (idempotency_key / естественный ключ), поэтому повтор POST не плодит дублей.
 */
export const MAX_ATTEMPTS = 4;
export const BASE_DELAY_MS = 500;
export const MAX_WAIT_MS = 20_000;
export const RETRY_STATUSES = new Set([429, 503]);

/** Retry-After: секунды или HTTP-дата → мс (null — не задан/не разобран). */
export function parseRetryAfter(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.max(0, t - now);
}

/** Пауза перед повтором номер `attempt` (1 — первый повтор). */
export function backoffDelay(attempt: number, retryAfterMs: number | null, rnd: () => number = Math.random): number {
  const exp = BASE_DELAY_MS * 2 ** (attempt - 1);
  const jitter = Math.floor(rnd() * BASE_DELAY_MS);
  return Math.max(retryAfterMs ?? 0, exp) + jitter;
}

export interface RetryDeps {
  sleep?: (ms: number) => Promise<void>;
  rnd?: () => number;
  onRetry?: (info: { attempt: number; status: number; delayMs: number }) => void;
}

/** Выполнить `doFetch` с повторами при 429/503. Возвращает последний Response. */
export async function fetchWithRetry(doFetch: () => Promise<Response>, deps: RetryDeps = {}): Promise<Response> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let res = await doFetch();
  for (let attempt = 1; attempt < MAX_ATTEMPTS && RETRY_STATUSES.has(res.status); attempt++) {
    const ra = parseRetryAfter(res.headers.get("retry-after"));
    if (ra !== null && ra > MAX_WAIT_MS) break;
    const delayMs = backoffDelay(attempt, ra, deps.rnd);
    deps.onRetry?.({ attempt, status: res.status, delayMs });
    await res.text().catch(() => ""); // освободить соединение
    await sleep(delayMs);
    res = await doFetch();
  }
  return res;
}
