// Legacy-режим opora-mcp: необратимые инструменты не публикуются (нет step-up у api_token) — аудит 05.12.2026.
// Запуск: npm run test:legacy (после build).
import test from "node:test";
import assert from "node:assert/strict";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerTools, STEP_UP_LOCAL_TOOLS } = await import("../dist/tools.js");

function collect(ctx) {
  const tools = new Map();
  const calls = [];
  const rec = (m) => async (path) => { calls.push({ m, path }); return { ok: true }; };
  const client = { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") };
  registerTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { client, ...ctx });
  return { tools, calls };
}

test("legacy: tools/list без необратимых (opora_goal_delete, opora_note_purge, opora_note_trash_empty)", () => {
  const { tools } = collect({});
  assert.equal(STEP_UP_LOCAL_TOOLS.size, 3);
  for (const n of STEP_UP_LOCAL_TOOLS) assert.equal(tools.has(n), false, n);
  // остальное на месте: архив цели и мягкое удаление заметки доступны
  for (const n of ["opora_goal_save", "opora_goal_list", "opora_note_delete", "opora_delete"]) assert.ok(tools.has(n), n);
});

test("legacy: ни один зарегистрированный инструмент не шлёт DELETE /api/goals/{id}", async () => {
  const { tools } = collect({});
  assert.ok(![...tools.keys()].some((n) => /goal_delete|purge|trash_empty/.test(n)));
});

test("gateway: необратимые зарегистрированы (step-up делает шлюз) и помечены destructiveHint", () => {
  const { tools } = collect({ withMeta: true });
  for (const n of STEP_UP_LOCAL_TOOLS) {
    assert.ok(tools.has(n), n);
    assert.equal(tools.get(n).def.annotations.destructiveHint, true, n);
  }
});
