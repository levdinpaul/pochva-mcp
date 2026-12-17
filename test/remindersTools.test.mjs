// Тесты MCP-инструментов напоминаний (задача 9004): регистрация, scope, маршруты и тела (мок core), инструкции.
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerRemindersTools } = await import("../dist/remindersTools.js");
const { toolMeta } = await import("../dist/tools.js");
const { INSTRUCTIONS } = await import("../dist/instructions.js");

const ID = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
const NAMES = ["opora_reminder_add", "opora_reminder_delete", "opora_reminder_list"];

function setup() {
  const tools = new Map();
  const calls = [];
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerRemindersTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { get: rec("GET"), post: rec("POST"), del: rec("DELETE") });
  const parse = (n, a) => z.object(tools.get(n).def.inputSchema).parse(a);
  const call = (n, a) => tools.get(n).h(parse(n, a));
  return { tools, calls, call, parse };
}

test("3 инструмента, русские описания", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), NAMES);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
});

test("scope: list — read, add — write, delete — opora:delete (обратимо, без step-up)", () => {
  assert.deepEqual(toolMeta("opora_reminder_list"), { scopes: ["opora:read"], readOnly: true, destructive: false });
  assert.deepEqual(toolMeta("opora_reminder_add"), { scopes: ["opora:write"], readOnly: false, destructive: false });
  const d = toolMeta("opora_reminder_delete");
  assert.ok(d.scopes.includes("opora:delete"), JSON.stringify(d));
  assert.equal(d.readOnly, false);
  assert.equal(d.destructive, false);
});

test("маршруты и тела", async () => {
  const { calls, call } = setup();
  await call("opora_reminder_list", {});
  await call("opora_reminder_list", { status: "all", limit: 5 });
  await call("opora_reminder_add", { text: " Позвонить маме ", at: "2026-12-18T18:00" });
  await call("opora_reminder_add", { text: "Купить билеты", at: "2026-12-18T17:00:00Z", task_id: ID });
  await call("opora_reminder_delete", { id: ID, confirm: true });
  assert.deepEqual(calls.map((c) => [c.m, c.path]), [
    ["GET", "/api/reminders"],
    ["GET", "/api/reminders?status=all&limit=5"],
    ["POST", "/api/reminders"],
    ["POST", "/api/reminders"],
    ["DELETE", `/api/reminders/${ID}`],
  ]);
  assert.deepEqual(calls[2].body, { text: "Позвонить маме", at: "2026-12-18T18:00" });
  assert.deepEqual(calls[3].body, { text: "Купить билеты", at: "2026-12-18T17:00:00Z", task_id: ID });
});

test("валидация: время, привязка, confirm", async () => {
  const { parse, call } = setup();
  assert.throws(() => parse("opora_reminder_add", { text: "x", at: "завтра в 6" }));
  assert.throws(() => parse("opora_reminder_add", { text: "", at: "2026-12-18T18:00" }));
  assert.throws(() => parse("opora_reminder_add", { text: "x", at: "2026-12-18T18:00", task_id: "nope" }));
  await assert.rejects(() => call("opora_reminder_add", { text: "x", at: "2026-12-18T18:00", task_id: ID, event_id: ID }));
  assert.throws(() => parse("opora_reminder_delete", { id: ID }));
  assert.throws(() => parse("opora_reminder_delete", { id: ID, confirm: false }));
});

test("инструкции: раздел про напоминания и версия", () => {
  for (const s of ["opora_reminder_add", "opora_reminder_list", "opora_reminder_delete", "Europe/Berlin"]) assert.ok(INSTRUCTIONS.includes(s), s);
  assert.match(INSTRUCTIONS, /Версия правил 2026-12-(17\.([4-9]|\d{2,})|1[89]\.\d+|[2-3]\d\.\d+)|Версия правил 202[7-9]/);
});
