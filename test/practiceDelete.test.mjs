// opora_practice_delete — мягкое удаление привычки через ядро: DELETE /api/practices/{id}, restore → POST /api/practices/{id}/restore.
// Запуск: npm run build && node --test test/practiceDelete.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerTools, toolMeta } = await import("../dist/tools.js");
const { INSTRUCTIONS } = await import("../dist/instructions.js");

const PID = "11111111-2222-4333-8444-555555555555";

/** Фейковое ядро с состоянием archived, как archivePractice в pochva-core. */
function setup() {
  const tools = new Map();
  const calls = [];
  const archived = new Map([[PID, false]]);
  const idFrom = (path) => decodeURIComponent(path.split("/")[3]);
  const del = async (path) => {
    calls.push(["DELETE", path]);
    const id = idFrom(path);
    if (archived.get(id)) return { status: "already_deleted", id };
    archived.set(id, true);
    return { status: "deleted", id };
  };
  const post = async (path, body) => {
    calls.push(["POST", path, body]);
    const id = idFrom(path);
    const was = archived.get(id) === true;
    archived.set(id, false);
    return { status: was ? "restored" : "already_active", id };
  };
  const fail = async (path) => { throw new Error(`неожиданный вызов ${path}`); };
  registerTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { client: { get: fail, post, patch: fail, del, put: fail }, withMeta: true });
  const run = async (args) => JSON.parse((await tools.get("opora_practice_delete").h(args)).content[0].text);
  return { run, calls, tools };
}

test("opora_practice_delete: удаление → DELETE /api/practices/{id}, status=deleted", async () => {
  const { run, calls } = setup();
  const r = await run({ id: PID });
  assert.equal(r.status, "deleted");
  assert.equal(r.id, PID);
  assert.deepEqual(calls, [["DELETE", `/api/practices/${PID}`]]);
});

test("opora_practice_delete: повторное удаление → already_deleted, не ошибка", async () => {
  const { run } = setup();
  await run({ id: PID });
  const r = await run({ id: PID });
  assert.equal(r.status, "already_deleted");
});

test("opora_practice_delete: restore=true → POST /api/practices/{id}/restore, status=restored; повтор — already_active", async () => {
  const { run, calls } = setup();
  await run({ id: PID });
  const r = await run({ id: PID, restore: true });
  assert.equal(r.status, "restored");
  assert.deepEqual(calls.at(-1).slice(0, 2), ["POST", `/api/practices/${PID}/restore`]);
  assert.equal((await run({ id: PID, restore: true })).status, "already_active");
  // restore=false — обычное удаление
  assert.equal((await run({ id: PID, restore: false })).status, "deleted");
});

test("opora_practice_delete: id экранируется в пути", async () => {
  const { run, calls } = setup();
  await run({ id: "a/b?c" });
  assert.deepEqual(calls, [["DELETE", "/api/practices/a%2Fb%3Fc"]]);
});

test("opora_practice_delete: scope delete, мягкое (не destructive), есть в правилах", () => {
  const m = toolMeta("opora_practice_delete");
  assert.equal(m.readOnly, false);
  assert.equal(m.destructive, false);
  assert.deepEqual(m.scopes, toolMeta("opora_goal_delete").scopes); // тот же DELETE-scope, что у других удалений
  assert.notDeepEqual(m.scopes, toolMeta("opora_practice_add").scopes);
  const { tools } = setup();
  assert.equal(tools.get("opora_practice_delete").def.annotations?.destructiveHint, false);
  assert.match(INSTRUCTIONS, /opora_practice_delete[^\n]*явной просьбе[^\n]*opora_practice_stats/);
});
