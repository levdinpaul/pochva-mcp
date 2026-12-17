// Тесты MCP-инструментов «Покупки»: регистрация, scope/annotations, маршруты к ядру (мок core).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerShoppingTools } = await import("../dist/shoppingTools.js");
const { toolMeta } = await import("../dist/tools.js");

const ID = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
function setup() {
  const tools = new Map();
  const calls = [];
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerShoppingTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { get: rec("GET"), post: rec("POST"), patch: rec("PATCH") });
  const call = (n, a) => tools.get(n).h(z.object(tools.get(n).def.inputSchema).parse(a));
  return { tools, calls, call };
}

test("4 инструмента, русские описания, нет удаления", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), ["opora_shopping_add", "opora_shopping_archive", "opora_shopping_list", "opora_shopping_toggle"]);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
});

test("scope и readOnly", () => {
  for (const n of ["opora_shopping_list", "opora_shopping_archive"]) {
    assert.deepEqual(toolMeta(n), { scopes: ["opora:read"], readOnly: true, destructive: false });
  }
  for (const n of ["opora_shopping_add", "opora_shopping_toggle"]) {
    assert.deepEqual(toolMeta(n), { scopes: ["opora:write"], readOnly: false, destructive: false });
  }
});

test("маршруты и тела", async () => {
  const { calls, call } = setup();
  await call("opora_shopping_list", {});
  await call("opora_shopping_add", { items: [{ title: "молоко", qty: 2 }] });
  await call("opora_shopping_toggle", { id: ID, done: true });
  await call("opora_shopping_archive", { limit: 5 });
  assert.deepEqual(calls.map((c) => [c.m, c.path]), [
    ["GET", "/api/shopping"], ["POST", "/api/shopping"], ["PATCH", `/api/shopping/items/${ID}`], ["GET", "/api/shopping/archive?limit=5"],
  ]);
  assert.deepEqual(calls[2].body, { done: true });
  assert.throws(() => call("opora_shopping_add", { items: [] }));
});
