// Тесты MCP-инструментов расписания Алисы и графика Флеге: регистрация, чтение, запись (мок клиента ядра), scope.
// Запуск: npm run test:schedule (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerScheduleTools } = await import("../dist/scheduleTools.js");
const { toolMeta } = await import("../dist/tools.js");

const cell = (s, n = "") => ({ s, n, c: null });
const empty = () => Array.from({ length: 6 }, () => cell(""));
const SCHED = {
  id: "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c", title: "Алиса", scope: "family", updated_at: "2026-12-01T00:00:00Z",
  data: {
    days: 5, subjects: [{ name: "Математика", color: "sky", teacher: "" }, { name: "Немецкий", color: "mint", teacher: "" }],
    rows: [
      { id: "r1", kind: "lesson", label: "1", start: "08:00", end: "08:45", cells: [cell("Математика"), ...empty().slice(1)] },
      { id: "b1", kind: "break", label: "", start: "08:45", end: "09:00", cells: empty() },
      { id: "r2", kind: "lesson", label: "2", start: "09:00", end: "09:45", cells: empty() },
    ],
  },
};
const ROSTER = {
  month: "2026-12", updated_at: null,
  config: {
    staff: [{ id: "s1", name: "Alisher", note: "" }, { id: "s2", name: "Shamir", note: "" }],
    types: [{ id: "d", label: "Д", name: "День", color: "butter", start: "06:00", end: "14:00" }, { id: "n", label: "Н", name: "Ночь", color: "slate", start: "22:00", end: "06:00" }, { id: "o", label: "О", name: "Отпуск", color: "mint", start: "", end: "" }],
  },
  cells: { s1: { 11: "n" }, s2: { 11: "d", 12: "d" } },
};

function setup() {
  const tools = new Map();
  const calls = [];
  const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
  const client = {
    get: async (path) => { calls.push({ m: "GET", path }); return path.startsWith("/api/roster") ? structuredClone(ROSTER) : path.includes("id=") ? structuredClone(SCHED) : { items: [structuredClone(SCHED)] }; },
    put: async (path, body) => { calls.push({ m: "PUT", path, body }); return { ok: true, updated_at: "2026-12-11T00:00:00Z" }; },
  };
  registerScheduleTools(server, client);
  const call = async (name, args) => { const t = tools.get(name); return JSON.parse((await t.handler(z.object(t.def.inputSchema).parse(args))).content[0].text); };
  return { tools, calls, call };
}

test("регистрация и scope: чтение opora:read, запись opora:write", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), ["opora_roster_get", "opora_roster_set", "opora_schedule_get", "opora_schedule_update"]);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
  for (const n of ["opora_schedule_get", "opora_roster_get"]) assert.deepEqual(toolMeta(n), { scopes: ["opora:read"], readOnly: true, destructive: false });
  for (const n of ["opora_schedule_update", "opora_roster_set"]) assert.deepEqual(toolMeta(n), { scopes: ["opora:write"], readOnly: false, destructive: false });
});

test("расписание: чтение целиком и одного дня", async () => {
  const { call } = setup();
  const all = await call("opora_schedule_get", {});
  assert.equal(all.title, "Алиса");
  assert.equal(all.by_day["Пн"][0].subject, "Математика");
  assert.equal(all.by_day["Пн"][1].break, true);
  assert.equal(all.by_day["Пн"][2].lesson, 2); // пауза не нумеруется
  const one = await call("opora_schedule_get", { day: "вт" });
  assert.equal(one.day, "Вт");
  assert.equal(one.rows.length, 3);
  await assert.rejects(call("opora_schedule_get", { day: 6 }), /день/); // 5-дневка
});

test("расписание: правка ячейки читает, меняет только её и пишет data", async () => {
  const { call, calls } = setup();
  const r = await call("opora_schedule_update", { changes: [{ day: "Ср", lesson: 2, subject: "Немецкий", note: "каб. 12" }] });
  assert.equal(r.changed[0].day, "Ср");
  const put = calls.find((c) => c.m === "PUT");
  assert.match(put.path, /^\/api\/schedule\?id=0b8f/);
  assert.equal(put.body.data.rows[2].cells[2].s, "Немецкий");
  assert.equal(put.body.data.rows[2].cells[2].n, "каб. 12");
  assert.equal(put.body.data.rows[0].cells[0].s, "Математика"); // остальное не тронуто
  const w = await call("opora_schedule_update", { changes: [{ day: 1, lesson: 1, subject: "Физика" }] });
  assert.match(w.warnings[0], /справочник/);
  const before = calls.filter((c) => c.m === "PUT").length;
  await assert.rejects(call("opora_schedule_update", { changes: [{ day: 1, lesson: 9, subject: "X" }] }), /урок 9/);
  await assert.rejects(call("opora_schedule_update", { changes: [{ day: 6, lesson: 1, subject: "X" }] }), /день/);
  assert.equal(calls.filter((c) => c.m === "PUT").length, before); // при ошибке записи нет
});

test("Флеге: чтение месяца и дня (11.12: ночь Alisher, день Shamir)", async () => {
  const { call, calls } = setup();
  const day = await call("opora_roster_get", { date: "2026-12-11" });
  assert.equal(calls[0].path, "/api/roster?month=2026-12");
  const night = day.work.find((w) => w.start === "22:00");
  const dayShift = day.work.find((w) => w.start === "06:00");
  assert.deepEqual(night.staff, ["Alisher"]);
  assert.deepEqual(dayShift.staff, ["Shamir"]);
  const m = await call("opora_roster_get", { month: "2026-12" });
  assert.equal(m.days_in_month, 31);
  assert.deepEqual(m.by_day[10]["Н"], ["Alisher"]);
  assert.deepEqual(m.totals.Shamir, { "Д": 2 });
});

test("Флеге: запись смены сливается с ячейками, ошибки — до записи", async () => {
  const { call, calls } = setup();
  const r = await call("opora_roster_set", { staff: "alisher", shift: "День", date: "2026-12-12" });
  assert.equal(r.changed, 1);
  const put = calls.find((c) => c.m === "PUT");
  assert.equal(put.path, "/api/roster?month=2026-12");
  assert.deepEqual(put.body.cells.s1, { 11: "n", 12: "d" });
  assert.deepEqual(put.body.cells.s2, { 11: "d", 12: "d" }); // чужое не тронуто
  await call("opora_roster_set", { staff: "Shamir", shift: "выходной", month: "2026-12", days: [11, 12] });
  const put2 = calls.filter((c) => c.m === "PUT")[1];
  assert.equal(put2.body.cells.s2, undefined);
  const n = calls.filter((c) => c.m === "PUT").length;
  await assert.rejects(call("opora_roster_set", { staff: "Nobody", shift: "Д", date: "2026-12-01" }), /не найден/);
  await assert.rejects(call("opora_roster_set", { staff: "Shamir", shift: "Х", date: "2026-12-01" }), /смена/);
  await assert.rejects(call("opora_roster_set", { staff: "Shamir", shift: "Д", month: "2026-12" }), /all_days|date/);
  await assert.rejects(call("opora_roster_set", { staff: "Shamir", shift: "Д", month: "2026-12", days: [32] }), /./);
  assert.equal(calls.filter((c) => c.m === "PUT").length, n);
  const all = await call("opora_roster_set", { staff: "Shamir", shift: "О", month: "2026-12", all_days: true });
  assert.equal(all.days.length, 31);
});
