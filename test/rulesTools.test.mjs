// Тесты prompt-9090: инструменты people/prefs/instructions, серверная инструкция при initialize,
// схемы people/personal, OAuth для ChatGPT (DCR + строгий allowlist + iss). Запуск: npm run test:rules (после build).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { z } from "zod";

const salt = randomBytes(16);
const N = 1024;
const hash = scryptSync("фраза-для-теста", salt, 32, { N, r: 8, p: 1 });
Object.assign(process.env, {
  OPORA_MCP_INBOUND_TOKEN: "inbound-test", OPORA_MCP_TOKEN: "core-test",
  OPORA_MCP_OAUTH_CLIENT_ID: "claude-static", OPORA_MCP_OAUTH_CLIENT_SECRET: "static-secret",
  OPORA_MCP_OAUTH_SIGNING_KEY: "k".repeat(40),
  OPORA_MCP_OAUTH_PASSWORD_HASH: `scrypt:${N}:8:1:${salt.toString("base64url")}:${hash.toString("base64url")}`,
});
const { registerRulesTools } = await import("../dist/rulesTools.js");
const { INSTRUCTIONS, INSTRUCTIONS_VERSION } = await import("../dist/instructions.js");
const { registerTools } = await import("../dist/tools.js");
const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");

function setupRules() {
  const tools = new Map();
  const calls = [];
  const rec = (m) => async (path, body) => { calls.push({ m, path, body }); return { ok: true }; };
  registerRulesTools({ registerTool: (n, d, h) => tools.set(n, { d, h }) }, { get: rec("GET"), patch: rec("PATCH") });
  return { tools, calls };
}

test("люди/настройки/инструкция: маршруты к ядру и содержимое", async () => {
  const { tools, calls } = setupRules();
  assert.deepEqual([...tools.keys()].sort(), ["opora_get_instructions", "opora_get_preferences", "opora_people", "opora_set_preferences"]);
  await tools.get("opora_people").h({});
  await tools.get("opora_get_preferences").h({});
  await tools.get("opora_set_preferences").h({ default_scope: "family" });
  assert.deepEqual(calls, [
    { m: "GET", path: "/api/people", body: undefined },
    { m: "GET", path: "/api/prefs", body: undefined },
    { m: "PATCH", path: "/api/prefs", body: { default_scope: "family" } },
  ]);
  const r = JSON.parse((await tools.get("opora_get_instructions").h({})).content[0].text);
  assert.equal(r.version, INSTRUCTIONS_VERSION);
  assert.equal(r.instructions, INSTRUCTIONS);
  for (const kw of ["Europe/Berlin", "personal=false", "people", "category", "conflict", "idempotency_key", "opora_people", "врач", "language_education"]) assert.ok(INSTRUCTIONS.includes(kw), kw);
  assert.throws(() => z.object(tools.get("opora_set_preferences").d.inputSchema).parse({ default_scope: "all" }));
});

test("initialize отдаёт instructions; новое подключение видит все инструменты (tools/list)", async () => {
  const connect = async () => {
    const server = new McpServer({ name: "opora-mcp", version: "t" }, { instructions: INSTRUCTIONS });
    registerTools(server);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "chatgpt-like", version: "1" });
    await client.connect(b);
    return client;
  };
  const c1 = await connect();
  assert.equal(c1.getInstructions(), INSTRUCTIONS);
  const names = (await c1.listTools()).tools.map((t) => t.name);
  for (const n of ["opora_people", "opora_get_preferences", "opora_set_preferences", "opora_get_instructions", "opora_add", "opora_update", "opora_batch", "opora_plan", "opora_list", "opora_note_add"])
    assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length, "нет дублей имён");
  // второе, независимое подключение — то же
  const c2 = await connect();
  assert.deepEqual((await c2.listTools()).tools.map((t) => t.name).sort(), names.slice().sort());
  // схемы: people и personal описаны, people принимает строку и массив
  const add = (await c1.listTools()).tools.find((t) => t.name === "opora_add");
  assert.ok(add.inputSchema.properties.people && add.inputSchema.properties.personal);
  assert.match(add.inputSchema.properties.personal.description, /ЛИЧНОЕ/);
  assert.match(add.inputSchema.properties.category.description, /врач/);
  const batch = (await c1.listTools()).tools.find((t) => t.name === "opora_batch");
  assert.ok(batch.inputSchema.properties.ops.items.properties.people);
});

// ── OAuth ───────────────────────────────────────────────────────────────────
const { default: express } = await import("express");
const { mountOAuth } = await import("../dist/oauth.js");
const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
mountOAuth(app);
// Песочница закрывает loopback TCP — слушаем unix-сокет и ходим http.request(socketPath); fetch-подобная обёртка.
import { request as httpRequest } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const sock = join(mkdtempSync(join(tmpdir(), "rules-")), "s.sock");
const srv = app.listen(sock);
const base = "http://opora.test";
test.after(() => srv.close());
function fetch(url, opts = {}) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const body = opts.body instanceof URLSearchParams ? opts.body.toString() : opts.body;
    const req = httpRequest({ socketPath: sock, path: u.pathname + u.search, method: opts.method ?? "GET", headers: { ...(opts.headers ?? {}), ...(body ? { "content-length": Buffer.byteLength(body) } : {}) } }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] ?? null }, text: async () => text, json: async () => JSON.parse(text) });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const CB = "https://chatgpt.com/connector/oauth/abc_DEF-123";
const FIXED = "https://chatgpt.com/connector_platform_oauth_redirect";
const reg = (redirect_uris) => fetch(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "ChatGPT", redirect_uris }) });

test("метаданные OAuth: DCR, iss, S256", async () => {
  const m = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.match(m.registration_endpoint, /\/register$/);
  assert.equal(m.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(m.code_challenge_methods_supported, ["S256"]);
});

test("DCR: чужие redirect_uri отвергаются (строгий allowlist)", async () => {
  for (const bad of ["https://evil.example/cb", "https://chatgpt.com.evil.example/connector/oauth/x", "http://chatgpt.com/connector/oauth/x", "https://chatgpt.com/connector/oauth/x?next=https://evil", "https://chatgpt.com/connector/oauth/", "https://chatgpt.com:444/connector/oauth/x", "https://chatgpt.com/connector/oauth/../x"]) {
    assert.equal((await reg([bad])).status, 400, bad);
  }
  assert.equal((await reg([CB, "https://evil.example/cb"])).status, 400);
  assert.equal((await reg([])).status, 400);
});

test("ChatGPT: DCR → authorize (кодовая фраза) → redirect с code и iss → /token (PKCE) → /mcp-токен валиден; refresh работает", async () => {
  for (const uri of [FIXED, CB]) {
    const r = await reg([uri]);
    assert.equal(r.status, 201);
    const c = await r.json();
    assert.equal(c.token_endpoint_auth_method, "none");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = { response_type: "code", client_id: c.client_id, redirect_uri: uri, scope: "pochva", state: "st1", code_challenge: challenge, code_challenge_method: "S256", resource: "https://d.pavellevdin.ru/mcp" };
    assert.equal((await fetch(`${base}/authorize?${new URLSearchParams(q)}`)).status, 200);
    // неверная фраза — кода нет
    const bad = await fetch(`${base}/authorize`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...q, password: "не та" }) });
    assert.equal(bad.status, 401);
    const good = await fetch(`${base}/authorize`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...q, password: "фраза-для-теста" }) });
    assert.equal(good.status, 302);
    const loc = new URL(good.headers.get("location"));
    assert.equal(loc.origin + loc.pathname, uri);
    assert.equal(loc.searchParams.get("iss"), "https://d.pavellevdin.ru");
    assert.equal(loc.searchParams.get("state"), "st1");
    const tok = async (extra) => fetch(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: c.client_id, ...extra }) });
    // неверный verifier и чужой client_id не проходят; код одноразовый
    const code = loc.searchParams.get("code");
    assert.equal((await tok({ grant_type: "authorization_code", code, redirect_uri: uri, code_verifier: "x".repeat(43) })).status, 400);
    const g2 = await fetch(`${base}/authorize`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...q, password: "фраза-для-теста" }) });
    const code2 = new URL(g2.headers.get("location")).searchParams.get("code");
    const ok = await tok({ grant_type: "authorization_code", code: code2, redirect_uri: uri, code_verifier: verifier, resource: "https://d.pavellevdin.ru/mcp" });
    assert.equal(ok.status, 200);
    const t = await ok.json();
    assert.ok(t.access_token && t.refresh_token);
    const { verifyAccessToken } = await import("../dist/oauth.js");
    assert.equal(verifyAccessToken(t.access_token), true);
    assert.equal((await tok({ grant_type: "authorization_code", code: code2, redirect_uri: uri, code_verifier: verifier })).status, 400); // повтор
    assert.equal((await tok({ grant_type: "refresh_token", refresh_token: t.refresh_token })).status, 200);
    // refresh другого клиента — отказ
    const other = await (await reg([FIXED])).json();
    const steal = await fetch(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: other.client_id, grant_type: "refresh_token", refresh_token: t.refresh_token }) });
    assert.equal(steal.status, 400);
  }
});

test("DCR-клиент не может использовать redirect, которого не регистрировал; чужой resource отвергается; Claude как раньше", async () => {
  const c = await (await reg([CB])).json();
  const q = { response_type: "code", client_id: c.client_id, redirect_uri: FIXED, code_challenge: "c", code_challenge_method: "S256" };
  assert.equal((await fetch(`${base}/authorize?${new URLSearchParams(q)}`)).status, 400);
  const q2 = { ...q, redirect_uri: CB, resource: "https://evil.example/mcp" };
  assert.equal((await fetch(`${base}/authorize?${new URLSearchParams(q2)}`)).status, 400);
  // выдуманный client_id
  assert.equal((await fetch(`${base}/authorize?${new URLSearchParams({ ...q, client_id: "nope", redirect_uri: CB })}`)).status, 400);
  // статический клиент Claude: свой redirect работает, без секрета на /token — 401
  const claude = { ...q, client_id: "claude-static", redirect_uri: "https://claude.ai/api/mcp/auth_callback" };
  assert.equal((await fetch(`${base}/authorize?${new URLSearchParams(claude)}`)).status, 200);
  const noSecret = await fetch(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: "claude-static", grant_type: "authorization_code", code: "x" }) });
  assert.equal(noSecret.status, 401);
});
