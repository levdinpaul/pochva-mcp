// Тесты MCP-инструментов «Документы v2» (prompt-9770): регистрация, маршруты/тела к ядру (мок core),
// fileParams, один источник файла, лимит base64, SSRF, scope/annotations. Запуск: npm run test:docs (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerDocsTools, DOC_BASE64_MAX_BYTES } = await import("../dist/docsTools.js");
const { toolMeta } = await import("../dist/tools.js");

const ID = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
function setup(fetchImpl) {
  const tools = new Map();
  const calls = [];
  const server = { registerTool: (name, def, handler) => tools.set(name, { def, handler }) };
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true, versions: [{ id: "v1" }] }; };
  registerDocsTools(server, { get: rec("GET"), post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") }, fetchImpl);
  const call = async (name, args) => {
    const t = tools.get(name);
    return t.handler(z.object(t.def.inputSchema).parse(args));
  };
  return { tools, calls, call };
}

const NAMES = [
  "opora_doc_search", "opora_doc_list", "opora_doc_get", "opora_doc_text", "opora_doc_link", "opora_doc_upload",
  "opora_doc_upload_start", "opora_doc_upload_finalize", "opora_doc_update", "opora_doc_version_list", "opora_doc_version_add",
  "opora_doc_links", "opora_doc_link_add", "opora_doc_link_remove", "opora_doc_linked",
  "opora_doc_link_targets", "opora_doc_reminder", "opora_doc_recognition", "opora_doc_suggest_fix",
  "opora_doc_categories", "opora_doc_category_save", "opora_doc_template_list", "opora_doc_create_from_template",
  "opora_drive_search", "opora_drive_get_metadata", "opora_drive_read",
  "opora_drive_doc_append", "opora_drive_doc_replace", "opora_drive_doc_create",
];

test("регистрируются все инструменты с русскими описаниями; удаления нет", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), [...NAMES].sort());
  for (const [, t] of tools) assert.match(t.def.description, /[а-яё]{4,}/i);
  assert.ok(![...tools.keys()].some((n) => /delete|remove_doc|purge/.test(n)));
});

test("маршруты и тела запросов к ядру", async () => {
  const { calls, call } = setup();
  await call("opora_doc_search", { q: "аренда", category: "contracts" });
  await call("opora_doc_list", { starred: true, sort: "expires", limit: 5 });
  await call("opora_doc_get", { id: ID });
  await call("opora_doc_text", { id: ID, offset: 100 });
  await call("opora_doc_link", { id: ID });
  await call("opora_doc_update", { id: ID, expires_on: "2031-05-01" });
  await call("opora_doc_links", { id: ID });
  await call("opora_doc_link_add", { id: ID, target_type: "goal", target_id: "g1" });
  await call("opora_doc_link_remove", { id: ID, link_id: "l1" });
  await call("opora_doc_linked", { type: "task", id: "t1" });
  await call("opora_doc_link_targets", { type: "goal", q: "дом" });
  await call("opora_doc_reminder", { id: ID, days_before: 30 });
  await call("opora_doc_recognition", { id: ID });
  await call("opora_doc_upload_start", { mode: "new", filename: "a.pdf", meta: { category: "contracts" } });
  await call("opora_doc_upload_finalize", { session_id: "s1" });
  const v = await call("opora_doc_version_list", { id: ID });
  assert.match(v.content[0].text, /"versions"/);
  assert.deepEqual(calls.map((c) => `${c.m} ${c.path}`), [
    "GET /api/docs?q=%D0%B0%D1%80%D0%B5%D0%BD%D0%B4%D0%B0&category=contracts",
    "GET /api/docs?sort=expires&limit=5&starred=1",
    `GET /api/docs/${ID}`,
    `GET /api/docs/${ID}/text?offset=100`,
    `POST /api/docs/${ID}/link-temp`,
    `PATCH /api/docs/${ID}`,
    `GET /api/docs/${ID}/links`,
    `POST /api/docs/${ID}/links`,
    `DELETE /api/docs/${ID}/links/l1`,
    "GET /api/docs/linked?type=task&id=t1",
    "GET /api/docs/link-targets?type=goal&q=%D0%B4%D0%BE%D0%BC",
    `POST /api/docs/${ID}/reminder`,
    `GET /api/docs/${ID}/recognition`,
    "POST /api/docs/upload-sessions",
    "POST /api/docs/upload-sessions/s1/finalize",
    `GET /api/docs/${ID}`,
  ]);
  assert.deepEqual(calls[5].body, { expires_on: "2031-05-01" });
  assert.deepEqual(calls[7].body, { target_type: "goal", target_id: "g1" });
  assert.deepEqual(calls[11].body, { days_before: 30 });
});

test("_meta openai/fileParams у upload и version_add; схема file: required только download_url и file_id", () => {
  const { tools } = setup();
  for (const n of ["opora_doc_upload", "opora_doc_version_add"]) {
    const d = tools.get(n).def;
    assert.deepEqual(d._meta["openai/fileParams"], ["file"]);
    const shape = d.inputSchema.file.unwrap().shape;
    assert.deepEqual(Object.keys(shape).sort(), ["download_url", "file_id", "file_name", "mime_type"]);
    const required = Object.keys(shape).filter((k) => !shape[k].isOptional()).sort();
    assert.deepEqual(required, ["download_url", "file_id"]);
  }
  assert.equal(tools.get("opora_doc_get").def._meta, undefined);
});

test("upload: file-param, base64 и url уходят в /api/docs/upload с meta", async () => {
  const fetchImpl = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  const { calls, call } = setup(fetchImpl);
  const file = { download_url: "https://files.example.com/x", file_id: "f1", file_name: "d.pdf" };
  await call("opora_doc_upload", { title: "Договор", category: "contracts", file });
  await call("opora_doc_upload", { title: "Т", data_base64: "AAAA", filename: "t.pdf" });
  await call("opora_doc_upload", { title: "U", url: "https://files.example.com/dir/u.pdf" });
  assert.equal(calls[0].path, "/api/docs/upload");
  assert.deepEqual(calls[0].body, { file, filename: "d.pdf", meta: { title: "Договор", category: "contracts" } });
  assert.deepEqual(calls[1].body, { data_base64: "AAAA", filename: "t.pdf", meta: { title: "Т" } });
  assert.equal(calls[2].body.filename, "u.pdf");
  assert.equal(calls[2].body.data_base64, Buffer.from([1, 2, 3]).toString("base64"));
});

test("дубли: allow_duplicate уходит в тело только если true; описания объясняют duplicate/unchanged", async () => {
  const { calls, call, tools } = setup();
  await call("opora_doc_upload", { title: "A", data_base64: "AAAA", filename: "a.pdf" });
  await call("opora_doc_upload", { title: "B", data_base64: "AAAA", filename: "a.pdf", allow_duplicate: true });
  await call("opora_doc_upload_start", { mode: "new", filename: "a.pdf", allow_duplicate: true, meta: { title: "C" } });
  assert.equal("allow_duplicate" in calls[0].body, false);
  assert.equal(calls[1].body.allow_duplicate, true);
  assert.equal(calls[2].body.allow_duplicate, true);
  const desc = (n) => tools.get(n).def.description;
  assert.match(desc("opora_doc_upload"), /duplicate=true/);
  assert.match(desc("opora_doc_upload"), /allow_duplicate/);
  assert.match(desc("opora_doc_upload_finalize"), /duplicate=true/);
  assert.match(desc("opora_doc_upload_finalize"), /unchanged=true/);
  assert.match(desc("opora_doc_version_add"), /unchanged=true/);
});

test("version_add: comment обязателен, тело содержит comment", async () => {
  const { calls, call } = setup();
  await assert.rejects(() => call("opora_doc_version_add", { id: ID, data_base64: "AAAA", filename: "a.pdf" }));
  await call("opora_doc_version_add", { id: ID, comment: "новая редакция", data_base64: "AAAA", filename: "a.pdf" });
  assert.equal(calls[0].path, `/api/docs/${ID}/versions`);
  assert.deepEqual(calls[0].body, { data_base64: "AAAA", filename: "a.pdf", comment: "новая редакция" });
});

test("ровно один источник файла", async () => {
  const { call } = setup();
  const file = { download_url: "https://a.example.com/x", file_id: "f" };
  await assert.rejects(() => call("opora_doc_upload", { title: "X" }), /ровно один/);
  await assert.rejects(() => call("opora_doc_upload", { title: "X", file, data_base64: "AAAA", filename: "a.pdf" }), /ровно один/);
  await assert.rejects(() => call("opora_doc_upload", { title: "X", data_base64: "AAAA", url: "https://a.example.com/x" }), /ровно один/);
});

test("лимит base64 8 МБ проверяется до отправки", async () => {
  const { calls, call } = setup();
  const big = "A".repeat(Math.ceil(((DOC_BASE64_MAX_BYTES + 10) * 4) / 3));
  await assert.rejects(() => call("opora_doc_upload", { title: "X", data_base64: big, filename: "a.pdf" }), /8 МБ/);
  assert.equal(calls.length, 0);
});

test("SSRF: localhost, 10.x, http — отказ без обращения к сети", async () => {
  let fetched = 0;
  const { calls, call } = setup(async () => { fetched++; return new Response("x"); });
  for (const url of ["https://localhost/a.pdf", "https://10.0.0.5/a.pdf", "http://files.example.com/a.pdf", "https://192.168.1.1/a", "https://169.254.169.254/x"]) {
    await assert.rejects(() => call("opora_doc_upload", { title: "X", url }), /url:/);
  }
  assert.equal(fetched, 0);
  assert.equal(calls.length, 0);
});

test("toolMeta: чтение — opora:read/readOnly, остальное — opora:write", () => {
  const READ = ["opora_doc_search", "opora_doc_list", "opora_doc_get", "opora_doc_text", "opora_doc_link", "opora_doc_version_list", "opora_doc_links", "opora_doc_linked", "opora_doc_link_targets", "opora_doc_recognition", "opora_doc_categories", "opora_doc_template_list", "opora_drive_search", "opora_drive_get_metadata", "opora_drive_read"];
  for (const n of NAMES) {
    const m = toolMeta(n);
    if (READ.includes(n)) assert.deepEqual([m.scopes, m.readOnly], [["opora:read"], true], n);
    else assert.deepEqual([m.scopes, m.readOnly, m.destructive], [["opora:write"], false, false], n);
  }
});

test("suggest_fix шлёт только action=suggest и не вызывает /recognition/apply", async () => {
  const { calls, call } = setup();
  await call("opora_doc_suggest_fix", { id: ID, key: "expires_on", value: "2031-05-01" });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { m: "POST", path: `/api/docs/${ID}/recognition`, body: { action: "suggest", key: "expires_on", value: "2031-05-01" } });
  assert.ok(!calls.some((c) => c.path.includes("apply")));
});

test("ownership work, свои категории, напоминания, шаблоны: маршруты и тела", async () => {
  const CID = "11111111-2222-4333-8444-555555555555";
  const RID = "66666666-7777-4888-8999-aaaaaaaaaaaa";
  const calls = [];
  const tools = new Map();
  const get = async (path) => { calls.push({ m: "GET", path }); return path === "/api/docs/categories" ? { custom: [
    { id: CID, title: "Бизнес-план", scope: "personal", archived: false },
    { id: "fam", title: "Дом", scope: "family", archived: false },
    { id: "old", title: "Архив", scope: "personal", archived: true }] } : { ok: true }; };
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerDocsTools({ registerTool: (n, d, h) => tools.set(n, { d, h }) }, { get, post: rec("POST"), patch: rec("PATCH"), del: rec("DELETE") });
  const call = (n, a) => tools.get(n).h(z.object(tools.get(n).d.inputSchema).parse(a));

  await call("opora_doc_list", { ownership: "work" });
  await call("opora_doc_update", { id: ID, ownership: "work", category: "Бизнес-план" });
  await call("opora_doc_reminder", { id: ID, title: "Проверить", date: "2027-03-04" });
  await call("opora_doc_reminder", { id: ID });
  await call("opora_doc_reminder", { id: ID, remove_reminder_id: RID });
  await assert.rejects(call("opora_doc_reminder", { id: ID, days_before: 5, title: "x", date: "2027-03-04" }), /что-то одно/);
  await assert.rejects(call("opora_doc_reminder", { id: ID, title: "x" }), /title, и date/);
  await call("opora_doc_category_save", { action: "create", title: "Налоги" });
  await call("opora_doc_category_save", { action: "archive", category_id: CID });
  await call("opora_doc_template_list", {});
  await call("opora_doc_create_from_template", { template: "plan90", values: { goal: "Г", start: "2026-12-10" }, ownership: "work", add_reminder: true, category: "Бизнес-план" });
  await assert.rejects(call("opora_doc_update", { id: ID, category: "Нет такой" }), /нет категории/);
  await assert.rejects(call("opora_doc_create_from_template", { template: "blank", values: { title: "t" }, scope: "family", category: "Бизнес-план" }), /другому пространству/);
  const sig = calls.filter((c) => c.m !== "GET" || c.path !== "/api/docs/categories").map((c) => `${c.m} ${c.path}`);
  assert.deepEqual(sig, [
    "GET /api/docs?scope=work",
    `GET /api/docs/${ID}`.replace(/.*/, `PATCH /api/docs/${ID}`),
    `POST /api/docs/${ID}/reminders`,
    `GET /api/docs/${ID}/reminders`,
    `DELETE /api/docs/${ID}/reminders/${RID}`,
    "POST /api/docs/categories",
    `PATCH /api/docs/categories/${CID}`,
    "GET /api/docs/templates",
    "POST /api/docs/from-template",
    `GET /api/docs/${ID}`, // определение scope документа для категории по названию (упавший вызов)
  ]);
  const by = (m, p) => calls.find((c) => c.m === m && c.path === p);
  assert.deepEqual(by("PATCH", `/api/docs/${ID}`).body, { category: CID, scope: "work" });
  assert.deepEqual(by("POST", `/api/docs/${ID}/reminders`).body, { title: "Проверить", date: "2027-03-04" });
  assert.deepEqual(by("PATCH", `/api/docs/categories/${CID}`).body, { archived: true });
  const ft = by("POST", "/api/docs/from-template").body;
  assert.equal(ft.template, "plan90");
  assert.equal(ft.add_reminder, true);
  assert.deepEqual([ft.meta.scope, ft.meta.category], ["work", CID]);
});

test("read-only scope: новые инструменты записи требуют opora:write", () => {
  for (const n of ["opora_doc_category_save", "opora_doc_create_from_template", "opora_doc_reminder"]) {
    assert.deepEqual(toolMeta(n).scopes, ["opora:write"], n);
    assert.equal(toolMeta(n).readOnly, false, n);
  }
});

const DRIVE_ID = "1iuORPY7u3tSsePN0T1-fBu4BLkY3bFMED9AVGloGEHU";

test("Google Диск: поиск/метаданные/чтение → маршруты ядра, только чтение", async () => {
  const { calls, call, tools } = setup();
  await call("opora_drive_search", { q: "03_learning_state" });
  await call("opora_drive_search", { q: "Deutsch", page_token: "tok-2", page_size: 5 });
  await call("opora_drive_get_metadata", { file_id: DRIVE_ID });
  await call("opora_drive_read", { file_id: DRIVE_ID, offset: 100, limit: 500 });
  assert.deepEqual(calls.map((c) => `${c.m} ${c.path}`), [
    "GET /api/docs/drive/search?q=03_learning_state",
    "GET /api/docs/drive/search?q=Deutsch&pageToken=tok-2&pageSize=5",
    `GET /api/docs/drive/files/${DRIVE_ID}`,
    `GET /api/docs/drive/files/${DRIVE_ID}/text?offset=100&limit=500`,
  ]);
  assert.match(tools.get("opora_drive_search").def.description, /opora_doc_search не нашёл — ищи на Google Диске/);
  for (const n of ["opora_drive_search", "opora_drive_get_metadata", "opora_drive_read"]) {
    assert.match(tools.get(n).def.description, /drive_search_scope_missing/, n);
    assert.deepEqual(toolMeta(n), { scopes: ["opora:read"], readOnly: true, destructive: false }, n);
  }
  assert.throws(() => z.object(tools.get("opora_drive_read").def.inputSchema).parse({ file_id: "../x" }));
  assert.throws(() => z.object(tools.get("opora_drive_search").def.inputSchema).parse({ q: "" }));
});

test("Google Документы: append/replace/create → POST в ядро, opora:write, не destructive, удаления нет", async () => {
  const { calls, call, tools } = setup();
  await call("opora_drive_doc_append", { file_id: DRIVE_ID, text: "Запись 09.12" });
  await call("opora_drive_doc_append", { file_id: DRIVE_ID, text: "!", newline_before: false });
  await call("opora_drive_doc_replace", { file_id: DRIVE_ID, find: "Modul 3", replace: "Modul 4" });
  await call("opora_drive_doc_replace", { file_id: DRIVE_ID, find: "a", replace: "", match_case: true });
  await call("opora_drive_doc_create", { name: "Журнал Claude", text: "Старт", parent_id: "folder0000001" });
  await call("opora_drive_doc_create", { name: "Пустой" });
  assert.deepEqual(calls.map((c) => [c.m, c.path, c.body]), [
    ["POST", `/api/docs/drive/files/${DRIVE_ID}/append`, { text: "Запись 09.12", newline_before: true }],
    ["POST", `/api/docs/drive/files/${DRIVE_ID}/append`, { text: "!", newline_before: false }],
    ["POST", `/api/docs/drive/files/${DRIVE_ID}/replace`, { find: "Modul 3", replace: "Modul 4", match_case: false }],
    ["POST", `/api/docs/drive/files/${DRIVE_ID}/replace`, { find: "a", replace: "", match_case: true }],
    ["POST", "/api/docs/drive/files", { name: "Журнал Claude", text: "Старт", parent_id: "folder0000001" }],
    ["POST", "/api/docs/drive/files", { name: "Пустой", text: undefined, parent_id: undefined }],
  ]);
  for (const n of ["opora_drive_doc_append", "opora_drive_doc_replace", "opora_drive_doc_create"]) {
    const d = tools.get(n).def.description;
    assert.match(d, /drive_write_scope_missing/, n);
    assert.match(d, /connect_url/, n);
    assert.match(d, /webViewLink, modifiedTime/, n);
    assert.deepEqual(toolMeta(n), { scopes: ["opora:write"], readOnly: false, destructive: false }, n);
  }
  assert.match(tools.get("opora_drive_doc_replace").def.description, /occurrences_changed/);
  const parse = (n, a) => z.object(tools.get(n).def.inputSchema).parse(a);
  assert.throws(() => parse("opora_drive_doc_append", { file_id: DRIVE_ID, text: "" }));
  assert.throws(() => parse("opora_drive_doc_append", { file_id: DRIVE_ID, text: "x".repeat(100001) }));
  assert.throws(() => parse("opora_drive_doc_append", { file_id: "../x", text: "x" }));
  assert.throws(() => parse("opora_drive_doc_replace", { file_id: DRIVE_ID, find: "", replace: "x" }));
  assert.throws(() => parse("opora_drive_doc_create", { name: "" }));
  assert.throws(() => parse("opora_drive_doc_create", { name: "x", parent_id: "bad id" }));
  assert.ok(![...tools.keys()].some((n) => n.startsWith("opora_drive_") && /delete|trash|remove/.test(n)));
});
