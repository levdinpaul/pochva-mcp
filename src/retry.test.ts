// npm test — повтор при 429/503 (prompt-9916).
import test from "node:test";
import assert from "node:assert/strict";
import { backoffDelay, fetchWithRetry, MAX_ATTEMPTS, parseRetryAfter } from "./retry.js";

const resp = (status: number, retryAfter?: string) =>
  new Response(JSON.stringify({ status }), { status, headers: retryAfter ? { "retry-after": retryAfter } : {} });

test("Retry-After: секунды, дата, мусор", () => {
  assert.equal(parseRetryAfter("7"), 7000);
  assert.equal(parseRetryAfter(new Date(1_000_000 + 3000).toUTCString(), 1_000_000), 3000);
  assert.equal(parseRetryAfter("soon"), null);
  assert.equal(parseRetryAfter(null), null);
});

test("backoff: экспонента + джиттер, не меньше Retry-After", () => {
  assert.equal(backoffDelay(1, null, () => 0), 500);
  assert.equal(backoffDelay(2, null, () => 0), 1000);
  assert.equal(backoffDelay(3, null, () => 0), 2000);
  assert.equal(backoffDelay(1, 5000, () => 0), 5000);
  const j = backoffDelay(1, null, () => 0.999);
  assert.ok(j >= 500 && j < 1000);
});

test("429 → повтор с учётом Retry-After → успех", async () => {
  const seq = [resp(429, "2"), resp(429), resp(200)];
  const delays: number[] = [];
  let calls = 0;
  const r = await fetchWithRetry(async () => seq[calls++], { sleep: async (ms) => void delays.push(ms), rnd: () => 0 });
  assert.equal(r.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [2000, 1000]);
});

test("503 подряд — не больше 4 попыток, отдаётся последний ответ", async () => {
  let calls = 0;
  const r = await fetchWithRetry(async () => (calls++, resp(503)), { sleep: async () => {}, rnd: () => 0 });
  assert.equal(r.status, 503);
  assert.equal(calls, MAX_ATTEMPTS);
});

test("400/404/500 не повторяются; Retry-After больше лимита — не ждём", async () => {
  for (const s of [400, 404, 500]) {
    let calls = 0;
    const r = await fetchWithRetry(async () => (calls++, resp(s)), { sleep: async () => {} });
    assert.equal(r.status, s);
    assert.equal(calls, 1);
  }
  let calls = 0;
  const r = await fetchWithRetry(async () => (calls++, resp(429, "120")), { sleep: async () => assert.fail("не должен ждать") });
  assert.equal(r.status, 429);
  assert.equal(calls, 1);
});
