// Тесты MCP-инструментов Vestora Goals: регистрация, маршруты/тела к ядру (мок core), схемы, sources по скоупам.
// Запуск: npm run test:goals (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerGoalsTools, goalSourcesFromScopes } = await import("../dist/goalsTools.js");
const { toolMeta, STEP_UP_LOCAL_TOOLS } = await import("../dist/tools.js");

const G = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
const T = "1c9f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6d";
const M = "2d0f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6e";
function setup(sources) {
  const tools = new Map();
  const calls = [];
  const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerGoalsTools(server, { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") }, sources);
  const call = async (name, args) => tools.get(name).handler(z.object(tools.get(name).def.inputSchema).parse(args));
  const bad = (name, args) => z.object(tools.get(name).def.inputSchema).safeParse(args).success === false;
  return { tools, calls, call, bad };
}

test("регистрация: 10 инструментов, русские описания, scope и step-up", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), [
    "opora_goal_delete", "opora_goal_get", "opora_goal_link", "opora_goal_list", "opora_goal_metric", "opora_goal_review",
    "opora_goal_save", "opora_task_due_history", "opora_time_add", "opora_time_list",
  ]);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
  for (const n of ["opora_goal_list", "opora_goal_get", "opora_goal_review", "opora_time_list", "opora_task_due_history"]) assert.equal(toolMeta(n).readOnly, true, n);
  for (const n of ["opora_goal_save", "opora_goal_link", "opora_goal_metric", "opora_time_add"]) assert.deepEqual(toolMeta(n).scopes, ["opora:write"], n);
  assert.deepEqual(toolMeta("opora_goal_delete").scopes, ["opora:delete"]);
  assert.equal(toolMeta("opora_goal_delete").destructive, true);
  assert.ok(STEP_UP_LOCAL_TOOLS.has("opora_goal_delete"));
});

test("маршруты и тела запросов к ядру", async () => {
  const { calls, call } = setup();
  await call("opora_goal_list", { all: true });
  await call("opora_goal_get", { id: G });
  await call("opora_goal_save", { title: "B1 к лету", area: "learning", horizon: "d90" });
  await call("opora_goal_save", { id: G, status: "paused" });
  await call("opora_goal_link", { action: "link", type: "task", goal_id: G, task_id: T });
  await call("opora_goal_link", { action: "unlink", type: "task", task_id: T });
  await call("opora_goal_link", { action: "link", type: "rule", goal_id: G, code: "lingua.lesson" });
  await call("opora_goal_metric", { action: "add", goal_id: G, title: "Клиенты", metric_key: "manual", target: 5 });
  await call("opora_goal_metric", { action: "value", metric_id: M, value: 2 });
  await call("opora_goal_metric", { action: "delete", metric_id: M });
  await call("opora_time_add", { task_id: T, minutes: 60, work_kind: "sales" });
  await call("opora_time_list", { task_id: T });
  await call("opora_task_due_history", { task_id: T });
  await call("opora_goal_delete", { id: G });
  assert.deepEqual(calls, [
    { m: "GET", path: "/api/goals?all=1", body: undefined },
    { m: "GET", path: `/api/goals/${G}`, body: undefined },
    { m: "POST", path: "/api/goals", body: { title: "B1 к лету", area: "learning", horizon: "d90" } },
    { m: "PATCH", path: `/api/goals/${G}`, body: { status: "paused" } },
    { m: "POST", path: `/api/goals/${G}/links`, body: { type: "task", task_id: T } },
    { m: "DELETE", path: "/api/goals/-/links", body: { type: "task", task_id: T } },
    { m: "POST", path: `/api/goals/${G}/links`, body: { type: "rule", code: "lingua.lesson" } },
    { m: "POST", path: `/api/goals/${G}/metrics`, body: { title: "Клиенты", metric_key: "manual", target: 5 } },
    { m: "POST", path: `/api/goals/metrics/${M}/values`, body: { value: 2, on_date: undefined, note: undefined } },
    { m: "DELETE", path: `/api/goals/metrics/${M}`, body: undefined },
    { m: "POST", path: `/api/tasks/${T}/time`, body: { minutes: 60, work_kind: "sales" } },
    { m: "GET", path: `/api/tasks/${T}/time`, body: undefined },
    { m: "GET", path: `/api/tasks/${T}/due-history`, body: undefined },
    { m: "DELETE", path: `/api/goals/${G}`, body: undefined },
  ]);
});

test("схемы: UUID, даты, минуты 1..720, закрытые списки", () => {
  const { bad } = setup();
  assert.ok(bad("opora_goal_get", { id: "../etc" }));
  assert.ok(bad("opora_time_add", { task_id: T, minutes: 0 }));
  assert.ok(bad("opora_time_add", { task_id: T, minutes: 721 }));
  assert.ok(bad("opora_time_add", { task_id: T, minutes: 30, work_kind: "sleep" }));
  assert.ok(bad("opora_goal_save", { title: "x", area: "sport" }));
  assert.ok(bad("opora_goal_save", { title: "x", area: "health", due_on: "15.12.2026" }));
  assert.ok(bad("opora_goal_metric", { action: "add", goal_id: G, metric_key: "hub.fit.weight" }));
  assert.ok(bad("opora_goal_link", { action: "link", type: "rule", goal_id: G, code: "fit.weight" }));
});

test("обязательные id: link без goal_id и value без metric_id — ошибка без запроса к ядру", async () => {
  const { calls, call } = setup();
  await assert.rejects(call("opora_goal_link", { action: "link", type: "task", task_id: T }), /goal_id/);
  await assert.rejects(call("opora_goal_metric", { action: "value", value: 1 }), /metric_id/);
  assert.equal(calls.length, 0);
});

test("обзор: sources — только по скоупам подключения", async () => {
  assert.deepEqual(goalSourcesFromScopes(["opora:read"]), { fit: false, lingua: false });
  assert.deepEqual(goalSourcesFromScopes(["opora:read", "fit:workouts:read", "lingua:read"]), { fit: true, lingua: true });
  assert.deepEqual(goalSourcesFromScopes(["fit:health:read", "lingua:write"]), { fit: false, lingua: false });
  const none = setup();
  await none.call("opora_goal_review", {});
  assert.equal(none.calls[0].path, "/api/goals/review?period=week");
  const lin = setup({ fit: false, lingua: true });
  await lin.call("opora_goal_review", { period: "month" });
  assert.equal(lin.calls[0].path, "/api/goals/review?period=month&sources=lingua");
});
