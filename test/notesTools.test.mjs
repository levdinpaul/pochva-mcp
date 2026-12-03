// Тесты MCP-инструментов «Заметок» (prompt-9901): регистрация, маршруты/тела к ядру (мок core),
// схемы zod, attach base64/URL с проверками размера и SSRF. Запуск: npm run test:notes (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

// config.ts требует эти переменные на импорте; в тесте — фиктивные значения.
for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerNotesTools, checkFileUrl, fetchAsBase64, NOTE_FILE_MAX_BYTES } = await import("../dist/notesTools.js");

const ID = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
function setup(fetchImpl) {
  const tools = new Map();
  const calls = [];
  const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true, path }; };
  const client = { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") };
  registerNotesTools(server, client, fetchImpl);
  const call = async (name, args) => {
    const t = tools.get(name);
    const parsed = z.object(t.def.inputSchema).parse(args);
    return t.handler(parsed);
  };
  return { tools, calls, call };
}

test("регистрируются все 11 инструментов с русскими описаниями", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), [
    "opora_note_add", "opora_note_attach", "opora_note_delete", "opora_note_get", "opora_note_list",
    "opora_note_purge", "opora_note_restore", "opora_note_search", "opora_note_to_task", "opora_note_trash_empty",
    "opora_note_update",
  ]);
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
});

test("маршруты и тела запросов к ядру", async () => {
  const { calls, call } = setup();
  await call("opora_note_add", { title: "Окно", body: "120×140", tags: ["ремонт"] });
  await call("opora_note_list", { sort: "title", trash: true });
  await call("opora_note_get", { id: ID });
  await call("opora_note_update", { id: ID, append: "молоко" });
  await call("opora_note_delete", { id: ID });
  await call("opora_note_restore", { id: ID });
  await call("opora_note_search", { q: "Steuer ID" });
  await call("opora_note_to_task", { id: ID, due: "2026-12-15", priority: "high" });
  assert.deepEqual(calls, [
    { m: "POST", path: "/api/notes", body: { title: "Окно", body: "120×140", tags: ["ремонт"] } },
    { m: "GET", path: "/api/notes?sort=title&trash=1&facets=1", body: undefined },
    { m: "GET", path: `/api/notes/${ID}`, body: undefined },
    { m: "PATCH", path: `/api/notes/${ID}`, body: { append: "молоко" } },
    { m: "DELETE", path: `/api/notes/${ID}`, body: undefined },
    { m: "POST", path: `/api/notes/${ID}/restore`, body: undefined },
    { m: "GET", path: "/api/notes/search?q=Steuer+ID", body: undefined },
    { m: "POST", path: `/api/notes/${ID}/to-task`, body: { due: "2026-12-15", priority: "high" } },
  ]);
});

test("схемы: id только UUID, срок только YYYY-MM-DD", async () => {
  const { call } = setup();
  await assert.rejects(call("opora_note_get", { id: "../../admin" }));
  await assert.rejects(call("opora_note_to_task", { id: ID, due: "15.12.2026" }));
  await assert.rejects(call("opora_note_search", { q: "" }));
});

test("attach base64: уходит в ядро; оба/ни одного источника и >15 МБ — отказ до ядра", async () => {
  const { calls, call } = setup();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");
  await call("opora_note_attach", { id: ID, data_base64: png, filename: "s.png" });
  assert.deepEqual(calls.at(-1), { m: "POST", path: `/api/notes/${ID}/attachments`, body: { data_base64: png, filename: "s.png" } });
  await assert.rejects(call("opora_note_attach", { id: ID }), /ровно один/);
  await assert.rejects(call("opora_note_attach", { id: ID, data_base64: png, url: "https://example.com/a.png" }), /ровно один/);
  const big = "A".repeat(Math.ceil((NOTE_FILE_MAX_BYTES + 100) / 3) * 4);
  await assert.rejects(call("opora_note_attach", { id: ID, data_base64: big }), /больше 15 МБ/);
  assert.equal(calls.length, 1);
});

test("attach url: скачивается, имя из пути, base64 в ядро", async () => {
  const bytes = Buffer.from("%PDF-1.4 test");
  const fake = async (u) => new Response(bytes, { status: 200, headers: { "content-length": String(bytes.length) } });
  const { calls, call } = setup(fake);
  await call("opora_note_attach", { id: ID, url: "https://files.example.com/docs/Bescheid%202026.pdf" });
  assert.deepEqual(calls.at(-1).body, { data_base64: bytes.toString("base64"), filename: "Bescheid 2026.pdf" });
});

test("attach url: SSRF и размер", async () => {
  for (const bad of ["http://example.com/a.png", "https://localhost/a", "https://127.0.0.1/a", "https://10.0.0.5/a", "https://192.168.1.1/a", "https://172.20.0.2/a", "https://[::1]/a", "https://vl-postgres/a", "https://169.254.169.254/latest"]) {
    assert.throws(() => checkFileUrl(bad), /url:/, bad);
  }
  assert.equal(checkFileUrl("https://fcbarcelona.com/x.png").hostname, "fcbarcelona.com");
  const huge = async () => new Response("x", { headers: { "content-length": String(NOTE_FILE_MAX_BYTES + 1) } });
  await assert.rejects(fetchAsBase64("https://example.com/big.png", huge), /больше 15 МБ/);
  const stream = async () => new Response(new Uint8Array(2048));
  await assert.rejects(fetchAsBase64("https://example.com/big.png", stream, 1024), /больше/);
  const e404 = async () => new Response("no", { status: 404 });
  await assert.rejects(fetchAsBase64("https://example.com/x.png", e404), /404/);
});

test("purge / trash_empty (prompt-9826): маршруты, тела, схемы; confirm только true", async () => {
  const { calls, call, tools } = setup();
  await call("opora_note_purge", { id: ID });
  await call("opora_note_trash_empty", { confirm: true });
  assert.deepEqual(calls, [
    { m: "DELETE", path: `/api/notes/${ID}?purge=1`, body: undefined },
    { m: "POST", path: "/api/notes/trash/empty", body: { confirm: true } },
  ]);
  await assert.rejects(call("opora_note_purge", { id: "../x" }));
  await assert.rejects(call("opora_note_trash_empty", {}));
  await assert.rejects(call("opora_note_trash_empty", { confirm: false }));
  await assert.rejects(call("opora_note_trash_empty", { confirm: "true" }));
  assert.equal(calls.length, 2, "при отказе схемы запросов к ядру нет");
  for (const n of ["opora_note_purge", "opora_note_trash_empty"]) assert.match(tools.get(n).def.description, /НЕОБРАТИМО/);
  // opora_note_delete по-прежнему только в корзину (без purge)
  await call("opora_note_delete", { id: ID });
  assert.equal(calls.at(-1).path, `/api/notes/${ID}`);
});
