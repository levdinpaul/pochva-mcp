// Тесты MCP-инструментов «Уведомления», «Фото и чеки», «Настройки» (prompt-9003): регистрация, scope, маршруты (мок core).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerSectionsTools } = await import("../dist/sectionsTools.js");
const { toolMeta } = await import("../dist/tools.js");
const { INSTRUCTIONS } = await import("../dist/instructions.js");

const ID = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
const READ = ["opora_notification_list", "opora_photo_list", "opora_photo_get", "opora_receipt_list", "opora_receipt_get", "opora_settings_get"];
const WRITE = ["opora_notification_read", "opora_settings_update"];

function setup() {
  const tools = new Map();
  const calls = [];
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerSectionsTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { get: rec("GET"), post: rec("POST"), patch: rec("PATCH") });
  const call = (n, a) => tools.get(n).h(z.object(tools.get(n).def.inputSchema).parse(a));
  return { tools, calls, call };
}

test("8 инструментов, русские описания, нет удаления и загрузки", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), [...READ, ...WRITE].sort());
  for (const [n, t] of tools) {
    assert.match(t.def.description, /[а-яё]{4,}/i);
    assert.doesNotMatch(n, /delete|purge|upload/);
  }
});

test("scope и readOnly", () => {
  for (const n of READ) assert.deepEqual(toolMeta(n), { scopes: ["opora:read"], readOnly: true, destructive: false });
  for (const n of WRITE) assert.deepEqual(toolMeta(n), { scopes: ["opora:write"], readOnly: false, destructive: false });
});

test("маршруты и тела", async () => {
  const { calls, call } = setup();
  await call("opora_notification_list", { limit: 10, unread_only: true });
  await call("opora_notification_read", { id: ID });
  await call("opora_notification_read", { all: true });
  await call("opora_photo_list", {});
  await call("opora_photo_get", { id: ID });
  await call("opora_receipt_list", { limit: 5 });
  await call("opora_receipt_get", { id: ID });
  await call("opora_settings_get", {});
  await call("opora_settings_update", { lead_minutes: [60], web_push: false });
  assert.deepEqual(calls.map((c) => [c.m, c.path]), [
    ["GET", "/api/notifications?limit=10&unread_only=true"],
    ["POST", "/api/notifications/read"],
    ["POST", "/api/notifications/read"],
    ["GET", "/api/photos/meta"],
    ["GET", `/api/photos/meta/${ID}`],
    ["GET", "/api/receipt?limit=5"],
    ["GET", `/api/receipt/${ID}`],
    ["GET", "/api/settings"],
    ["PATCH", "/api/settings"],
  ]);
  assert.deepEqual(calls[1].body, { id: ID });
  assert.deepEqual(calls[2].body, { all: true });
  assert.deepEqual(calls[8].body, { lead_minutes: [60], web_push: false });
});

test("валидация: опасные поля и пустые вызовы отвергаются", async () => {
  const { call } = setup();
  await assert.rejects(async () => call("opora_notification_read", {}));
  await assert.rejects(async () => call("opora_notification_read", { id: ID, all: true }));
  await assert.rejects(async () => call("opora_settings_update", {}));
  assert.throws(() => call("opora_photo_get", { id: "x" }));
  assert.throws(() => call("opora_settings_update", { default_scope: "public" }));
  // email/password не входят в схему — zod их отбрасывает, в ядро не уходят
  const { calls, call: c2 } = setup();
  await c2("opora_settings_update", { web_push: true, email: "a@b.c", password: "x" });
  assert.deepEqual(calls[0].body, { web_push: true });
});

test("инструкции: новые разделы и версия", () => {
  for (const s of ["УВЕДОМЛЕНИЯ И НАПОМИНАНИЯ", "ФОТО И ЧЕКИ", "НАСТРОЙКИ", "opora_notification_list", "opora_receipt_get", "opora_settings_update"]) assert.ok(INSTRUCTIONS.includes(s), s);
  assert.match(INSTRUCTIONS, /Версия правил 2026-12-(1[7-9]\.[2-9]|[2-3]\d\.\d+)|Версия правил 202[7-9]/); // разделы 9003 появились в .2, дальше версия только растёт
});
