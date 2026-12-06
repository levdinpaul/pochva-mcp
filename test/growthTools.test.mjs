// Тесты MCP-инструментов «Моё развитие»: регистрация, scope, маршруты/тела к ядру (мок core), схемы.
// Запуск: npm run test:growth (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerGrowthTools } = await import("../dist/growthTools.js");
const { toolMeta } = await import("../dist/tools.js");

const C = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
const S = "1c9f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6d";
const G = "2d0f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6e";
const T = "3e1f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6f";
function setup() {
  const tools = new Map();
  const calls = [];
  const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerGrowthTools(server, { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") });
  const parse = (name, args) => z.object(tools.get(name).def.inputSchema).parse(args);
  const call = async (name, args) => tools.get(name).handler(parse(name, args));
  const bad = (name, args) => z.object(tools.get(name).def.inputSchema).safeParse(args).success === false;
  return { tools, calls, call, bad };
}
const strip = (b) => (b && typeof b === "object" ? JSON.parse(JSON.stringify(b)) : b);

test("регистрация: 13 инструментов, scope чтения/записи, без удаления", () => {
  const { tools } = setup();
  assert.equal(tools.size, 13);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
  for (const n of ["opora_growth_overview", "opora_growth_plan", "opora_growth_cycle_get", "opora_growth_sprint_get", "opora_growth_week"]) assert.equal(toolMeta(n).readOnly, true, n);
  for (const n of [...tools.keys()].filter((n) => !toolMeta(n).readOnly)) {
    assert.deepEqual(toolMeta(n).scopes, ["opora:write"], n);
    assert.equal(toolMeta(n).destructive, false, n);
  }
});

test("маршруты и тела запросов", async () => {
  const { calls, call } = setup();
  await call("opora_growth_overview", { lang: "de" });
  await call("opora_growth_plan", {});
  await call("opora_growth_cycle_get", { id: C });
  await call("opora_growth_sprint_get", { id: S });
  await call("opora_growth_week", { week_start: "2026-12-07" });
  await call("opora_growth_week_save", { wins: "w" });
  await call("opora_growth_year_save", { starts_on: "2026-12-04", first_cycle_ends_on: "2027-03-04" });
  await call("opora_growth_year_save", { id: C, vision: "v" });
  await call("opora_growth_cycle_save", { id: C, intention: "i", goal_action: "add", goal_id: G, focus: "f" });
  await call("opora_growth_cycle_close", { id: C, outcomes: { [G]: "carried" } });
  await call("opora_growth_sprint_save", { days: 20, task_ids: [T] });
  await call("opora_growth_sprint_save", { id: S, review: "r", task_ids: [T] });
  await call("opora_growth_sprint_items", { id: S, action: "remove", task_ids: [T] });
  await call("opora_growth_sprint_close", { id: S, carry_open: true });
  await call("opora_growth_area_save", { title: "Спорт", color: "teal", codes: ["health"] });
  await call("opora_growth_area_save", { goal_id: G, area_id: null });
  assert.deepEqual(calls.map((c) => ({ ...c, body: strip(c.body) })), [
    { m: "GET", path: "/api/growth?lang=de", body: undefined },
    { m: "GET", path: "/api/growth/plan", body: undefined },
    { m: "GET", path: `/api/growth/cycles/${C}`, body: undefined },
    { m: "GET", path: `/api/growth/sprints/${S}`, body: undefined },
    { m: "GET", path: "/api/growth/week?week_start=2026-12-07", body: undefined },
    { m: "POST", path: "/api/growth/week", body: { wins: "w" } },
    { m: "POST", path: "/api/growth/year", body: { starts_on: "2026-12-04", first_cycle_ends_on: "2027-03-04" } },
    { m: "PATCH", path: `/api/growth/year/${C}`, body: { vision: "v" } },
    { m: "PATCH", path: `/api/growth/cycles/${C}`, body: { intention: "i" } },
    { m: "POST", path: `/api/growth/cycles/${C}/goals`, body: { action: "add", goal_id: G, focus: "f" } },
    { m: "POST", path: `/api/growth/cycles/${C}/close`, body: { outcomes: { [G]: "carried" } } },
    { m: "POST", path: "/api/growth/sprints", body: { days: 20, task_ids: [T] } },
    { m: "PATCH", path: `/api/growth/sprints/${S}`, body: { review: "r" } },
    { m: "POST", path: `/api/growth/sprints/${S}/items`, body: { action: "add", task_ids: [T] } },
    { m: "POST", path: `/api/growth/sprints/${S}/items`, body: { action: "remove", task_ids: [T] } },
    { m: "POST", path: `/api/growth/sprints/${S}/close`, body: { carry_open: true } },
    { m: "POST", path: "/api/growth/areas", body: { title: "Спорт", color: "teal", codes: ["health"] } },
    { m: "POST", path: "/api/growth/goal-area", body: { goal_id: G, area_id: null } },
  ]);
});

test("схемы: даты, uuid, исходы, длина спринта, пустая правка цикла", async () => {
  const { bad, call } = setup();
  assert.ok(bad("opora_growth_week", { week_start: "07.12.2026" }));
  assert.ok(bad("opora_growth_cycle_get", { id: "x" }));
  assert.ok(bad("opora_growth_cycle_close", { id: C, outcomes: { [G]: "done" } }));
  assert.ok(bad("opora_growth_sprint_save", { days: 91 }));
  assert.ok(bad("opora_growth_area_save", { color: "#fff" }));
  await assert.rejects(call("opora_growth_cycle_save", { id: C }), /нечего менять/);
  await assert.rejects(call("opora_growth_cycle_save", { id: C, goal_action: "add" }), /goal_id/);
});
