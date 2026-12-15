// Тесты шлюза vestora-mcp (MCP_MODE=gateway), prompt-9103. Запуск: npm run test:gateway (после build).
// Чёрный ящик: поднимаем dist/server.js в gateway-режиме и мок-стенд (Vestora ID/ядро Опоры/FitHilf/Lingua)
// на локальных http-серверах. Ключи генерируются здесь же. Без сети и без реальных секретов.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESOURCE = "https://vestoralife.de/mcp";
const ISSUER = "https://vestoralife.de";
const GW_ID = "vestora-mcp-gw";
const GW_SECRET = "gw-secret-SENTINEL-4f9a";
const KID = "test-k1";

// ── ключи и JWT ────────────────────────────────────────────────────────────────────────────────
const good = generateKeyPairSync("rsa", { modulusLength: 2048 });
const evil = generateKeyPairSync("rsa", { modulusLength: 2048 });
const goodJwk = { ...good.publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims, { typ = "at+jwt", key = good.privateKey, kid = KID } = {}) {
  const data = `${b64({ alg: "RS256", typ, kid })}.${b64(claims)}`;
  return `${data}.${cryptoSign("RSA-SHA256", Buffer.from(data), key).toString("base64url")}`;
}
const now = () => Math.floor(Date.now() / 1000);
function at(over = {}, opts) {
  const sub = over.sub ?? "user-A";
  return jwt(
    { iss: ISSUER, sub, aud: RESOURCE, client_id: "mcp-abc", scope: "opora:read", gid: over.gid ?? `grant-${sub}`, jti: randomUUID(), iat: now(), exp: now() + 600, ...over },
    opts,
  );
}
function decode(t) {
  return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());
}
const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))));
const opHash = (gid, sub, tool, args) => {
  const { confirmation_id, client_request_id, ...rest } = args;
  return createHash("sha256").update(`${gid}|${sub}|${tool}|${canon(rest)}`).digest("hex");
};

// ── мок-стенд ──────────────────────────────────────────────────────────────────────────────────
const CATALOG = [
  "opora:read", "opora:write", "opora:delete",
  "fit:profile:read", "fit:workouts:read", "fit:health:read", "fit:workouts:write", "fit:plans:write",
  "fit:results:write", "fit:goals:write", "fit:data:delete", "fit:settings:write",
  "lingua:read", "lingua:write", "lingua:delete",
];
const st = {
  exchanges: [], revoked: new Set(), narrowed: new Map(), confirmations: new Map(), unlinked: new Set(),
  strictJti: new Set(), seenJti: new Set(), lastFitHost: null, leaked: [], noProduct: new Set(), kontoCalls: [],
};
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };

function verifyGw(req, aud) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  if (!m) return null;
  const [h, p, s] = m[1].split(".");
  if (!s || !cryptoVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), good.publicKey, Buffer.from(s, "base64url"))) return null;
  const head = JSON.parse(Buffer.from(h, "base64url"));
  const c = decode(m[1]);
  if (head.typ !== "vestora-gw+jwt" || c.aud !== aud || c.exp < now() || c.iss !== ISSUER) return null;
  if (st.strictJti.has(aud)) {
    if (st.seenJti.has(c.jti)) return null; // приложение отвергает повтор jti
    st.seenJti.add(c.jti);
  }
  return c;
}

function exchange(form, res) {
  const subj = form.get("subject_token");
  const [h, p, s] = subj.split(".");
  if (!cryptoVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), good.publicKey, Buffer.from(s, "base64url"))) return send(res, 400, { error: "invalid_grant" });
  const c = decode(subj);
  if (![RESOURCE, "https://innovatoor.de/mcp", "https://innovatoor.de/app/mcp"].includes(c.aud) || c.exp < now()) return send(res, 400, { error: "invalid_grant" });
  if (st.revoked.has(c.gid)) return send(res, 400, { error: "invalid_grant" });
  const grant = st.narrowed.get(c.gid) ?? c.scope.split(" ");
  const want = form.get("scope").split(" ");
  if (!want.every((x) => grant.includes(x))) return send(res, 400, { error: "invalid_scope" });
  const aud = form.get("audience");
  if (st.noProduct.has(c.sub) && aud === "fithilf") return send(res, 403, { error: "product_not_enabled" });
  const extra = {};
  const cid = form.get("confirmation_id");
  if (cid) {
    const cf = st.confirmations.get(cid);
    if (!cf || cf.gid !== c.gid || !cf.approved || cf.used) return send(res, 400, { error: "confirmation_required" });
    if (cf.hash !== form.get("operation_hash")) return send(res, 400, { error: "confirmation_mismatch" });
    cf.used = true;
    extra.cnf_op = cf.hash;
  }
  const prefix = { opora: "opora:", fithilf: "fit:", lingua: "lingua:", konto: "konto:" }[aud];
  const claims = {
    iss: ISSUER, sub: c.sub, aud, scope: want.map((x) => x.slice(prefix.length)).join(" "), gid: c.gid, client_id: c.client_id,
    client_name: "Test", act: { sub: "vestora-mcp-gw" }, jti: randomUUID(), iat: now(), exp: now() + 60, ...extra,
  };
  st.exchanges.push({ aud, sub: c.sub, scope: want.join(" "), cnf: Boolean(cid) });
  send(res, 200, { access_token: jwt(claims, { typ: "vestora-gw+jwt" }), issued_token_type: "urn:ietf:params:oauth:token-type:jwt", token_type: "N_A", expires_in: 60 });
}

function rpcApp(aud, req, res, body) {
  if (aud === "fithilf") st.lastFitHost = req.headers.host;
  const c = verifyGw(req, aud);
  if (!c) return send(res, 401, { error: "unauthorized" });
  const msg = JSON.parse(body);
  const sc = c.scope.split(" ");
  const reply = (result) => send(res, 200, { jsonrpc: "2.0", id: msg.id, result });
  if (msg.method === "tools/list") {
    const tools = aud === "fithilf"
      ? [{ name: "fithilf_week_plan", description: "План недели", inputSchema: { type: "object", properties: {} } }]
      : [
          sc.includes("read") && { name: "lingua_profile_get", description: "Профиль", inputSchema: { type: "object", properties: {} } },
          sc.includes("write") && { name: "lingua_word_add", description: "Добавить слово", inputSchema: { type: "object", properties: { word: { type: "string" } } } },
          sc.includes("delete") && { name: "lingua_word_delete", description: "Удалить слово", inputSchema: { type: "object", properties: { id: { type: "string" } } } },
        ].filter(Boolean);
    return reply({ tools });
  }
  const { name, arguments: args = {} } = msg.params;
  if (st.unlinked.has(c.sub)) {
    const e = { error: "account_not_linked", app: aud };
    return reply({ isError: true, content: [{ type: "text", text: JSON.stringify(e) }], structuredContent: e });
  }
  if (name === "lingua_word_delete") {
    if (!c.cnf_op) return reply({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: "confirmation_required" }) }] });
    if (c.cnf_op !== opHash(c.gid, c.sub, name, args)) return reply({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: "confirmation_mismatch" }) }] });
  }
  return reply({ content: [{ type: "text", text: JSON.stringify({ app: aud, sub: c.sub, tool: name }) }] });
}

const stack = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const body = req.method === "POST" ? await readBody(req) : "";
  if (url.pathname === "/oidc/jwks") return send(res, 200, { keys: [goodJwk] });
  if (url.pathname === "/.well-known/oauth-authorization-server") return send(res, 200, { scopes_supported: [...CATALOG, "offline_access"] });
  if (url.pathname === "/oidc/token") {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${GW_ID}:${GW_SECRET}`).toString("base64")}`) return send(res, 401, { error: "invalid_client" });
    return exchange(new URLSearchParams(body), res);
  }
  if (url.pathname === "/api/internal/mcp/confirmations") {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${GW_ID}:${GW_SECRET}`).toString("base64")}`) return send(res, 401, { error: "invalid_client" });
    const b = JSON.parse(body);
    const c = decode(b.subject_token);
    const id = `cf-${randomUUID().slice(0, 8)}`;
    st.confirmations.set(id, { gid: c.gid, hash: b.operation_hash, tool: b.tool, approved: false, used: false });
    return send(res, 201, { confirmation_id: id, confirm_url: `https://vestoralife.de/konto/confirm/${id}`, expires_at: new Date(Date.now() + 600_000).toISOString() });
  }
  if (url.pathname === "/mcp/gw") return rpcApp("fithilf", req, res, body);
  if (url.pathname === "/api/internal/mcp") return rpcApp("lingua", req, res, body);
  if (url.pathname === "/api/internal/konto-mcp") {
    const c = verifyGw(req, "konto");
    if (!c) return send(res, 401, { error: "unauthorized" });
    const b = JSON.parse(body);
    st.kontoCalls.push({ tool: b.tool, args: b.args, scope: c.scope, cnf: c.cnf_op ?? null, sub: c.sub });
    if (["konto_app_revoke", "konto_admin_entitlement_set"].includes(b.tool) && c.cnf_op !== opHash(c.gid, c.sub, b.tool, b.args)) return send(res, 403, { error: "confirmation_required" });
    return send(res, 200, { ok: true, tool: b.tool, scope: c.scope });
  }
  if (url.pathname.startsWith("/api/")) {
    const c = verifyGw(req, "opora");
    if (!c) return send(res, 401, { error: "unauthorized" });
    if (st.unlinked.has(c.sub) && url.pathname === "/api/people") return send(res, 403, { error: "product_not_enabled" });
    return send(res, 200, { sub: c.sub, scope: c.scope, path: url.pathname, search: url.search, method: req.method });
  }
  send(res, 404, { error: "not_found" });
});

// ── запуск шлюза ───────────────────────────────────────────────────────────────────────────────
let stackPort;
const procs = [];
async function startGw(port, extra = {}) {
  const base = `http://127.0.0.1:${stackPort}`;
  const env = {
    PATH: process.env.PATH, PORT: String(port), MCP_MODE: "gateway",
    VESTORA_ISSUER: ISSUER, VESTORA_MCP_RESOURCE: RESOURCE,
    VESTORA_JWKS_URL: `${base}/oidc/jwks`, VESTORA_TOKEN_URL: `${base}/oidc/token`, OPORA_CORE_URL: base,
    FITHILF_GW_URL: `${base}/mcp/gw`, LINGUA_GW_URL: `${base}/api/internal/mcp`,
    VESTORA_GW_CLIENT_ID: GW_ID, VESTORA_GW_CLIENT_SECRET: GW_SECRET, ...extra,
  };
  const child = spawn(process.execPath, ["dist/server.js"], { cwd: ROOT, env });
  const logs = [];
  child.stdout.on("data", (d) => logs.push(String(d)));
  child.stderr.on("data", (d) => logs.push(String(d)));
  procs.push(child);
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return { url: `http://127.0.0.1:${port}`, logs }; } catch { /* ещё не слушает */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`gateway не стартовал: ${logs.join("")}`);
}

let gw, gwLimited;
before(async () => {
  await new Promise((r) => stack.listen(0, "127.0.0.1", r));
  stackPort = stack.address().port;
  gw = await startGw(18788);
  gwLimited = await startGw(18789, { MCP_RATE_CALL_PER_MIN: "3" });
});
after(() => { procs.forEach((p) => p.kill()); stack.close(); });

let rpcId = 0;
async function post(base, token, method, params) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* не JSON */ }
  return { status: res.status, headers: res.headers, json };
}
const list = async (token) => (await post(gw.url, token, "tools/list", {})).json.result.tools.map((t) => t.name);
const call = async (token, name, args = {}) => (await post(gw.url, token, "tools/call", { name, arguments: args })).json.result;
const textOf = (r) => JSON.parse(r.content[0].text);
const reset = () => { st.exchanges.length = 0; st.revoked.clear(); st.narrowed.clear(); st.unlinked.clear(); st.strictJti.clear(); st.seenJti.clear(); };

// ── 401 и metadata ────────────────────────────────────────────────────────────────────────────
test("без токена: 401 + WWW-Authenticate с resource_metadata", async () => {
  const r = await post(gw.url, null, "tools/list", {});
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), 'Bearer resource_metadata="https://vestoralife.de/.well-known/oauth-protected-resource"');
});

test("PRM: resource, authorization_servers, scopes_supported = каталог ядра", async () => {
  for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    const prm = await (await fetch(`${gw.url}${p}`)).json();
    assert.equal(prm.resource, RESOURCE);
    assert.deepEqual(prm.authorization_servers, [ISSUER]);
    const as = await (await fetch(`http://127.0.0.1:${stackPort}/.well-known/oauth-authorization-server`)).json();
    assert.deepEqual([...prm.scopes_supported].sort(), as.scopes_supported.filter((s) => s !== "offline_access").sort());
  }
});

test("подделки и чужие токены → 401 invalid_token", async () => {
  const bad = {
    "неверный aud": at({ aud: "https://evil.example/mcp" }),
    "неверный iss": at({ iss: "https://evil.example" }),
    "просрочен": at({ exp: now() - 120 }),
    "чужой ключ": at({}, { key: evil.privateKey }),
    "typ=vestora-gw+jwt вместо at+jwt": at({}, { typ: "vestora-gw+jwt" }),
    "нет gid": at({ gid: "" }),
    "не JWT": "opaque-token-123",
  };
  for (const [why, tok] of Object.entries(bad)) {
    const r = await post(gw.url, tok, "tools/list", {});
    assert.equal(r.status, 401, why);
    assert.match(r.headers.get("www-authenticate"), /resource_metadata=.*error="invalid_token"/, why);
  }
});

// ── scope ──────────────────────────────────────────────────────────────────────────────────────
test("tools/list показывает только разрешённое scope", async () => {
  const ro = await list(at({ scope: "opora:read" }));
  assert.ok(ro.includes("opora_people") && ro.includes("opora_get_instructions"));
  assert.ok(!ro.includes("opora_add") && !ro.includes("opora_delete") && !ro.includes("opora_note_purge"));
  assert.ok(!ro.some((n) => n.startsWith("fithilf_") || n.startsWith("lingua_")));

  const all = await list(at({ scope: "opora:read opora:write opora:delete fit:workouts:read lingua:read lingua:write" }));
  assert.ok(all.includes("opora_add") && all.includes("opora_note_purge") && all.includes("fithilf_week_plan"));
  assert.ok(all.includes("lingua_profile_get") && all.includes("lingua_word_add") && !all.includes("lingua_word_delete"));
});

test("annotations: readOnlyHint / destructiveHint", async () => {
  const r = await post(gw.url, at({ scope: "opora:read opora:write opora:delete" }), "tools/list", {});
  const by = Object.fromEntries(r.json.result.tools.map((t) => [t.name, t.annotations]));
  assert.equal(by.opora_people.readOnlyHint, true);
  assert.equal(by.opora_add.readOnlyHint, false);
  assert.equal(by.opora_note_purge.destructiveHint, true);
  assert.equal(by.opora_delete.destructiveHint, false);
});

test("вызов без нужного scope → insufficient_scope (до обращения к ядру)", async () => {
  reset();
  const tok = at({ scope: "opora:read" });
  const r = await call(tok, "opora_budget_limit_set", { category: "еда", amount: 100 });
  assert.equal(r.isError, true);
  assert.equal(textOf(r).error, "insufficient_scope");
  const f = await call(tok, "fithilf_week_plan");
  assert.equal(textOf(f).error, "insufficient_scope");
  assert.equal(st.exchanges.length, 0);
});

test("scope сужен в Konto после выдачи токена → insufficient_scope от exchange", async () => {
  reset();
  const tok = at({ sub: "user-N", scope: "opora:read opora:write" });
  st.narrowed.set("grant-user-N", ["opora:read"]);
  const r = await call(tok, "opora_budget_limit_set", { category: "еда", amount: 100 });
  assert.equal(textOf(r).error, "insufficient_scope");
  assert.equal(r.isError, true);
});

// ── изоляция пользователей ────────────────────────────────────────────────────────────────────
test("чужой sub: каждый получает данные только своего sub (ядро, FitHilf, Lingua)", async () => {
  reset();
  const sc = "opora:read fit:workouts:read lingua:read";
  const a = at({ sub: "user-A", scope: sc });
  const b = at({ sub: "user-B", scope: sc });
  for (const [tok, sub] of [[a, "user-A"], [b, "user-B"]]) {
    assert.equal(textOf(await call(tok, "opora_people")).sub, sub);
    assert.equal(textOf(await call(tok, "fithilf_week_plan")).sub, sub);
    assert.equal(textOf(await call(tok, "lingua_profile_get")).sub, sub);
  }
  assert.ok(st.exchanges.every((e) => ["user-A", "user-B"].includes(e.sub)));
});

test("FitHilf получает Host fit.vestoralife.de", async () => {
  await call(at({ scope: "fit:workouts:read" }), "fithilf_week_plan");
  assert.equal(st.lastFitHost, "fit.vestoralife.de");
});

// ── отзыв, нет аккаунта ───────────────────────────────────────────────────────────────────────
test("отозванный грант: exchange invalid_grant → HTTP 401", async () => {
  reset();
  const tok = at({ sub: "user-R", scope: "opora:read" });
  assert.equal(textOf(await call(tok, "opora_people")).sub, "user-R");
  st.revoked.add("grant-user-R");
  // другой токен того же гранта: кэш по (gid, sub, …) не совпадает — идёт свежий exchange и получает invalid_grant
  const bad = await post(gw.url, at({ sub: "user-R2", scope: "opora:read", gid: "grant-user-R" }), "tools/call", { name: "opora_people", arguments: {} });
  assert.equal(bad.status, 401);
  assert.match(bad.headers.get("www-authenticate"), /error="invalid_token"/);
});

test("отзыв на step-up пути → isError invalid_grant (не 500)", async () => {
  reset();
  const tok = at({ sub: "user-R3", scope: "opora:delete", gid: "g-r3" });
  const first = await call(tok, "opora_note_trash_empty", { confirm: true });
  const id = textOf(first).confirmation_id;
  st.confirmations.get(id).approved = true;
  st.revoked.add("g-r3");
  const r = await call(tok, "opora_note_trash_empty", { confirm: true, confirmation_id: id });
  assert.equal(r.isError, true);
  assert.equal(textOf(r).error, "invalid_grant");
});

test("нет аккаунта: account_not_linked + connect_url (FitHilf, Lingua), product_not_enabled (Опора)", async () => {
  reset();
  st.unlinked.add("user-X");
  const tok = at({ sub: "user-X", scope: "opora:read fit:workouts:read lingua:read" });
  const f = await call(tok, "fithilf_week_plan");
  assert.equal(f.isError, true);
  assert.equal(f.structuredContent.error, "account_not_linked");
  const l = await call(tok, "lingua_profile_get");
  assert.equal(l.structuredContent.error, "account_not_linked");
  const o = await call(tok, "opora_people");
  assert.equal(o.isError, true);
  assert.equal(o.structuredContent.error, "product_not_enabled");
  assert.match(o.structuredContent.connect_url, /konto\/products/);
  assert.match(o.structuredContent.message, /Ссылка/);
});

// ── step-up ────────────────────────────────────────────────────────────────────────────────────
test("step-up Lingua: confirmation_required → подтверждение → успех; подмена аргументов → mismatch; повтор → отказ", async () => {
  reset();
  const tok = at({ sub: "user-S", scope: "lingua:read lingua:delete", gid: "g-s" });
  const tools = (await post(gw.url, tok, "tools/list", {})).json.result.tools;
  assert.ok(tools.find((t) => t.name === "lingua_word_delete").inputSchema.properties.confirmation_id);

  const first = await call(tok, "lingua_word_delete", { id: "w1" });
  assert.equal(first.isError, true);
  const cr = textOf(first);
  assert.equal(cr.error, "confirmation_required");
  assert.match(cr.confirm_url, /^https:\/\/vestoralife\.de\/konto\/confirm\//);
  assert.ok(cr.confirmation_id);

  st.confirmations.get(cr.confirmation_id).approved = true;
  // аргументы изменены после подтверждения
  const mism = await call(tok, "lingua_word_delete", { id: "OTHER", confirmation_id: cr.confirmation_id });
  assert.equal(textOf(mism).error, "confirmation_mismatch");

  // новое подтверждение, те же аргументы
  const cr2 = textOf(await call(tok, "lingua_word_delete", { id: "w1" }));
  st.confirmations.get(cr2.confirmation_id).approved = true;
  const okRes = await call(tok, "lingua_word_delete", { id: "w1", confirmation_id: cr2.confirmation_id });
  assert.notEqual(okRes.isError, true);
  assert.equal(textOf(okRes).tool, "lingua_word_delete");
  // повтор того же подтверждения — отказ
  const again = await call(tok, "lingua_word_delete", { id: "w1", confirmation_id: cr2.confirmation_id });
  assert.equal(again.isError, true);
});

test("step-up Опоры: opora_note_trash_empty проходит только с подтверждением", async () => {
  reset();
  const tok = at({ sub: "user-S2", scope: "opora:delete", gid: "g-s2" });
  const first = await call(tok, "opora_note_trash_empty", { confirm: true });
  const cr = textOf(first);
  assert.equal(cr.error, "confirmation_required");
  assert.equal(st.exchanges.length, 0); // до подтверждения обмена нет
  st.confirmations.get(cr.confirmation_id).approved = true;
  const r = await call(tok, "opora_note_trash_empty", { confirm: true, confirmation_id: cr.confirmation_id });
  assert.notEqual(r.isError, true);
  assert.equal(textOf(r).path, "/api/notes/trash/empty");
  assert.equal(st.exchanges.at(-1).cnf, true);
  // хеш в подтверждении = контракт sha256(gid|sub|tool|canonical(args))
  assert.equal(st.confirmations.get(cr.confirmation_id).hash, opHash("g-s2", "user-S2", "opora_note_trash_empty", { confirm: true }));
});

// ── Vestora Goals ──────────────────────────────────────────────────────────────────────────────
test("Goals: tools/list по scope; review включает FitHilf/Lingua только при их скоупе", async () => {
  reset();
  const ro = await list(at({ scope: "opora:read" }));
  assert.ok(ro.includes("opora_goal_list") && ro.includes("opora_goal_review") && ro.includes("opora_task_due_history"));
  assert.ok(!ro.includes("opora_goal_save") && !ro.includes("opora_time_add") && !ro.includes("opora_goal_delete"));
  const only = textOf(await call(at({ sub: "user-G1", scope: "opora:read" }), "opora_goal_review", { period: "month" }));
  assert.equal(only.path, "/api/goals/review");
  assert.equal(only.search, "?period=month");
  const fit = textOf(await call(at({ sub: "user-G2", scope: "opora:read fit:workouts:read" }), "opora_goal_review", {}));
  assert.equal(fit.search, "?period=week&sources=fit");
  const both = textOf(await call(at({ sub: "user-G3", scope: "opora:read fit:workouts:read lingua:read" }), "opora_goal_review", {}));
  assert.equal(both.search, "?period=week&sources=fit%2Clingua");
  // запись времени без opora:write — отказ до ядра
  const w = await call(at({ sub: "user-G4", scope: "opora:read" }), "opora_time_add", { task_id: "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c", minutes: 30 });
  assert.equal(textOf(w).error, "insufficient_scope");
});

test("Goals: opora_goal_delete — только с подтверждением человеком, хеш по {id}", async () => {
  reset();
  const id = "0b8f8c1e-6a4d-4e0b-9c57-1d2e3f4a5b6c";
  const tok = at({ sub: "user-GD", scope: "opora:read opora:delete", gid: "g-gd" });
  const first = textOf(await call(tok, "opora_goal_delete", { id }));
  assert.equal(first.error, "confirmation_required");
  assert.equal(st.exchanges.length, 0);
  assert.equal(st.confirmations.get(first.confirmation_id).hash, opHash("g-gd", "user-GD", "opora_goal_delete", { id }));
  st.confirmations.get(first.confirmation_id).approved = true;
  const r = await call(tok, "opora_goal_delete", { id, confirmation_id: first.confirmation_id });
  assert.notEqual(r.isError, true);
  assert.equal(textOf(r).path, `/api/goals/${id}`);
  assert.equal(textOf(r).method, "DELETE");
  assert.equal(st.exchanges.at(-1).cnf, true);
});

// ── кэш exchange ───────────────────────────────────────────────────────────────────────────────
test("кэш exchange: повторные вызовы не ходят в AS; ключ — пользователь/приложение/scope", async () => {
  reset();
  const tok = at({ sub: "user-C", scope: "opora:read opora:write" });
  await call(tok, "opora_people");
  await call(tok, "opora_people");
  await call(tok, "opora_get_preferences");
  assert.equal(st.exchanges.length, 1);
  await call(at({ sub: "user-C2", scope: "opora:read" }), "opora_people");
  assert.equal(st.exchanges.length, 2); // другой sub — свой токен
});

test("приложение отвергает повтор jti → один повтор с новым exchange, вызов успешен", async () => {
  reset();
  st.strictJti.add("fithilf");
  const tok = at({ sub: "user-J", scope: "fit:workouts:read" });
  for (let i = 0; i < 3; i++) assert.equal(textOf(await call(tok, "fithilf_week_plan")).sub, "user-J");
  st.strictJti.delete("fithilf");
});

test("кэш не живёт дольше exp access-токена (юнит ExchangeClient с часами)", async () => {
  Object.assign(process.env, { MCP_MODE: "gateway", VESTORA_GW_CLIENT_ID: "a", VESTORA_GW_CLIENT_SECRET: "b" });
  const { ExchangeClient } = await import("../dist/exchange.js");
  let t = 1_000_000_000_000;
  let n = 0;
  const fetchFn = async () => { n++; return new Response(JSON.stringify({ access_token: `t${n}`, expires_in: 60 }), { status: 200 }); };
  const ex = new ExchangeClient({ tokenUrl: "http://x/t", clientId: "a", clientSecret: "b", cacheMaxSec: 45, fetchFn, now: () => t });
  const p = { sub: "u", gid: "g", clientId: "c", scopes: ["opora:read"], rawToken: "raw", exp: t / 1000 + 30 };
  assert.equal(await ex.token({ principal: p, app: "opora" }), "t1");
  t += 10_000;
  assert.equal(await ex.token({ principal: p, app: "opora" }), "t1"); // кэш: до exp access-токена ещё 20 с
  t += 21_000; // access-токен пользователя истёк (30 с) — кэш недействителен
  assert.equal(await ex.token({ principal: p, app: "opora" }), "t2");
  // TTL записи = min(expires_in-15, лимит 45, exp-now) ≤ 45 с, даже если access-токен живёт долго
  const p2 = { ...p, exp: t / 1000 + 600 };
  assert.equal(await ex.token({ principal: p2, app: "lingua", scopes: ["lingua:read"] }), "t3");
  t += 44_000;
  assert.equal(await ex.token({ principal: p2, app: "lingua", scopes: ["lingua:read"] }), "t3");
  t += 2_000;
  assert.equal(await ex.token({ principal: p2, app: "lingua", scopes: ["lingua:read"] }), "t4");
  // step-up не кэшируется
  await ex.token({ principal: p2, app: "opora", stepUp: { confirmationId: "c", operationHash: "h" } });
  await ex.token({ principal: p2, app: "opora", stepUp: { confirmationId: "c", operationHash: "h" } });
  assert.equal(n, 6);
});

// ── лимиты и секреты ──────────────────────────────────────────────────────────────────────────
test("rate limit по gid: чужой gid не страдает", async () => {
  const a = at({ sub: "user-L", gid: "g-limit-a", scope: "opora:read" });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await post(gwLimited.url, a, "tools/call", { name: "opora_get_instructions", arguments: {} })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  const other = await post(gwLimited.url, at({ sub: "user-M", gid: "g-limit-b", scope: "opora:read" }), "tools/call", { name: "opora_get_instructions", arguments: {} });
  assert.equal(other.status, 200);
});

test("статический Bearer владельца в gateway-режиме отключён", async () => {
  const r = await post(gw.url, "inbound-test", "tools/list", {});
  assert.equal(r.status, 401);
});

test("в логах нет токенов и секрета клиента шлюза", async () => {
  const log = gw.logs.join("");
  assert.ok(log.includes("mcp.request"));
  assert.ok(!log.includes(GW_SECRET));
  assert.ok(!/eyJ[\w-]{10,}\.[\w-]{10,}\./.test(log), "JWT в логе");
  assert.ok(!/Bearer\s+\S{10,}/.test(log));
});

test("initialize отдаёт инструкцию шлюза", async () => {
  const r = await post(gw.url, at({ scope: "opora:read" }), "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.match(r.json.result.instructions, /account_not_linked/);
  assert.equal(r.json.result.serverInfo.name, "vestora-mcp");
});

// ── innovatoor-MCP (задача 9699): второй экземпляр того же образа, MCP_GROUPS=opora,fithilf ────────────────
const INNO_RES = "https://innovatoor.de/mcp";
const INNO_PRM = "https://innovatoor.de/.well-known/oauth-protected-resource/mcp";
let inno;
async function innoGw() {
  inno ??= await startGw(18886, {
    MCP_GROUPS: "opora,fithilf",
    VESTORA_ISSUER: "https://innovatoor.de",
    VESTORA_ID_ISSUERS: `https://innovatoor.de,${ISSUER}`,
    VESTORA_MCP_RESOURCE: INNO_RES,
    VESTORA_PRM_URL: INNO_PRM,
    MCP_SERVER_NAME: "innovatoor-mcp",
    MCP_SERVER_TITLE: "Innovatoor",
    MCP_RESOURCE_NAME: "Innovatoor MCP",
    MCP_WEBSITE_URL: "https://innovatoor.de",
    MCP_ICONS: "https://innovatoor.de/icon-512.png,https://innovatoor.de/icon-192.png",
  });
  return inno;
}
const innoAt = (over = {}) => at({ iss: "https://innovatoor.de", aud: INNO_RES, ...over });

test("innovatoor: 401 без токена → resource_metadata innovatoor.de/…/mcp; PRM без lingua", async () => {
  const g = await innoGw();
  const r = await post(g.url, null, "initialize", {});
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("www-authenticate"), `Bearer resource_metadata="${INNO_PRM}"`);
  const prm = await (await fetch(`${g.url}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(prm.resource, INNO_RES);
  assert.deepEqual(prm.authorization_servers, ["https://innovatoor.de"]);
  assert.equal(prm.resource_name, "Innovatoor MCP");
  assert.ok(prm.scopes_supported.includes("opora:read") && prm.scopes_supported.includes("fit:workouts:read"));
  assert.ok(!prm.scopes_supported.some((s) => s.startsWith("lingua:")));
});

test("innovatoor: токен vestoralife.de/mcp не подходит (aud), токен innovatoor — подходит", async () => {
  const g = await innoGw();
  assert.equal((await post(g.url, at({ scope: "opora:read" }), "tools/list", {})).status, 401);
  const ok = await post(g.url, innoAt({ scope: "opora:read" }), "tools/list", {});
  assert.equal(ok.status, 200);
});

test("innovatoor: lingua_* не видны и не вызываются даже со scope lingua; opora/fithilf работают", async () => {
  const g = await innoGw();
  reset();
  // iss vestoralife.de: допустим шлюзом (VESTORA_ID_ISSUERS), а фейковый AS теста меняет только его
  const tok = at({ aud: INNO_RES, sub: "user-inno", scope: "opora:read fit:workouts:read lingua:read" });
  const names = (await post(g.url, tok, "tools/list", {})).json.result.tools.map((t) => t.name);
  assert.ok(names.includes("opora_people"));
  assert.ok(names.some((n) => n.startsWith("fithilf_")));
  assert.ok(!names.some((n) => n.startsWith("lingua_")));
  const r = (await post(g.url, tok, "tools/call", { name: "lingua_words_list", arguments: {} })).json.result;
  assert.equal(r.isError, true);
  assert.equal(r.structuredContent.error, "unknown_tool");
});

test("innovatoor: initialize — имя/иконки/websiteUrl из env, инструкция без Lingua", async () => {
  const g = await innoGw();
  const r = await post(g.url, innoAt({ scope: "opora:read" }), "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  const si = r.json.result.serverInfo;
  assert.equal(si.name, "innovatoor-mcp");
  assert.equal(si.title, "Innovatoor");
  assert.equal(si.websiteUrl, "https://innovatoor.de");
  assert.equal(si.icons[0].src, "https://innovatoor.de/icon-512.png");
  assert.deepEqual(si.icons[0].sizes, ["512x512"]);
  assert.match(r.json.result.instructions, /^Innovatoor MCP — единый вход/);
  assert.ok(!r.json.result.instructions.includes("lingua_"));
  assert.match(r.json.result.instructions, /--- ОПОРА ---/);
});

test("vestoralife: MCP_NOTICE ставится в начало инструкции, остальное прежнее", async () => {
  const g = await startGw(18887, { MCP_NOTICE: "Опора и FitHilf переехали: подключите https://innovatoor.de/mcp" });
  const r = await post(g.url, at({ scope: "opora:read" }), "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.match(r.json.result.instructions, /^ВАЖНО: Опора и FitHilf переехали: подключите https:\/\/innovatoor\.de\/mcp\n\nVestora MCP — единый вход/);
  assert.equal(r.json.result.serverInfo.name, "vestora-mcp");
});

// ── группа konto и пользовательский /app/mcp (задача 9691) ────────────────────────────────────────────────
const APP_RES = "https://innovatoor.de/app/mcp";
let kontoGw, appGw;
const owner = (over = {}) => at({ iss: "https://innovatoor.de", aud: INNO_RES, sub: "user-owner", ...over });
async function kontoStart() {
  kontoGw ??= await startGw(18890, {
    MCP_GROUPS: "opora,fithilf,lingua,konto",
    VESTORA_ISSUER: "https://innovatoor.de", VESTORA_ID_ISSUERS: `https://innovatoor.de,${ISSUER}`,
    VESTORA_MCP_RESOURCE: INNO_RES, VESTORA_PRM_URL: INNO_PRM, MCP_SERVER_NAME: "innovatoor-mcp", MCP_SERVER_TITLE: "Innovatoor",
  });
  return kontoGw;
}
async function appStart() {
  appGw ??= await startGw(18891, {
    MCP_GROUPS: "opora,fithilf",
    VESTORA_ISSUER: "https://innovatoor.de", VESTORA_ID_ISSUERS: `https://innovatoor.de,${ISSUER}`,
    VESTORA_MCP_RESOURCE: APP_RES, VESTORA_PRM_URL: "https://innovatoor.de/.well-known/oauth-protected-resource/app/mcp",
    MCP_SERVER_NAME: "innovatoor-app-mcp", MCP_SERVER_TITLE: "Innovatoor", KONTO_CONNECT_URL: "https://innovatoor.de/konto/products", FITHILF_CONNECT_URL: "https://fithilf.innovatoor.de/auth/vestora",
  });
  return appGw;
}
const namesOf = async (g, tok) => (await post(g.url, tok, "tools/list", {})).json.result.tools.map((t) => t.name);

test("konto: PRM содержит konto:*; tools/list по scope — read без admin/write; admin только со scope admin; всё konto_* + opora/fit/lingua", async () => {
  const g = await kontoStart();
  const prm = await (await fetch(`${g.url}/.well-known/oauth-protected-resource/mcp`)).json();
  for (const sc of ["konto:read", "konto:write", "konto:admin", "opora:read", "lingua:read"]) assert.ok(prm.scopes_supported.includes(sc), sc);
  const rd = await namesOf(g, owner({ scope: "opora:read konto:read" }));
  assert.deepEqual(rd.filter((n) => n.startsWith("konto_")).sort(), ["konto_apps_list", "konto_products_list", "konto_profile_get", "konto_sessions_list"]);
  const all = await namesOf(g, owner({ scope: "opora:read fit:workouts:read lingua:read konto:read konto:write konto:admin" }));
  assert.equal(all.filter((n) => n.startsWith("konto_")).length, 9);
  assert.ok(all.some((n) => n.startsWith("opora_")) && all.some((n) => n.startsWith("fithilf_")) && all.some((n) => n.startsWith("lingua_")));
  assert.ok(!all.some((n) => n.startsWith("bridge_") || n.startsWith("leads_")), "bridge/leads подключает 9688");
});

test("konto: вызов идёт обменом audience=konto и POST /api/internal/konto-mcp; без scope — insufficient_scope", async () => {
  const g = await kontoStart();
  reset();
  st.kontoCalls.length = 0;
  const tok = owner({ scope: "konto:read" });
  const r = (await post(g.url, tok, "tools/call", { name: "konto_profile_get", arguments: {} })).json.result;
  assert.equal(r.isError, undefined);
  assert.deepEqual(textOf(r), { ok: true, tool: "konto_profile_get", scope: "read" });
  assert.deepEqual(st.exchanges.map((e) => e.aud), ["konto"]);
  assert.equal(st.kontoCalls[0].tool, "konto_profile_get");
  const bad = (await post(g.url, tok, "tools/call", { name: "konto_admin_stats", arguments: {} })).json.result;
  assert.equal(bad.structuredContent.error, "insufficient_scope");
  assert.deepEqual(bad.structuredContent.required_scopes, ["konto:admin"]);
  assert.equal(st.kontoCalls.length, 1, "в ядро запрос не ушёл");
});

test("konto: step-up — konto_admin_entitlement_set без confirmation_id → confirmation_required; после подтверждения тот же вызов проходит, чужие аргументы — mismatch", async () => {
  const g = await kontoStart();
  reset();
  st.kontoCalls.length = 0;
  const tok = owner({ scope: "konto:admin", gid: "grant-owner-1" });
  const args = { user_id: "11111111-1111-4111-8111-111111111111", product: "lingua", plan: "trial", days: 14 };
  const r1 = (await post(g.url, tok, "tools/call", { name: "konto_admin_entitlement_set", arguments: args })).json.result;
  assert.equal(r1.structuredContent.error, "confirmation_required");
  assert.match(r1.structuredContent.confirm_url, /\/konto\/confirm\/cf-/);
  assert.equal(st.kontoCalls.length, 0, "до подтверждения в ядро не ходили");
  st.confirmations.get(r1.structuredContent.confirmation_id).approved = true;
  const r2 = (await post(g.url, tok, "tools/call", { name: "konto_admin_entitlement_set", arguments: { ...args, confirmation_id: r1.structuredContent.confirmation_id } })).json.result;
  assert.equal(r2.isError, undefined, JSON.stringify(r2));
  assert.equal(st.kontoCalls[0].cnf, opHash("grant-owner-1", "user-owner", "konto_admin_entitlement_set", args));
  // тот же id с другими аргументами — mismatch (подтверждение одноразовое и привязано к хешу)
  const r3 = (await post(g.url, tok, "tools/call", { name: "konto_admin_entitlement_set", arguments: { ...args, days: 3650, confirmation_id: r1.structuredContent.confirmation_id } })).json.result;
  assert.ok(["confirmation_mismatch", "confirmation_required"].includes(r3.structuredContent.error), JSON.stringify(r3));
});

test("konto: по умолчанию (MCP_GROUPS пуст, vestoralife.de/mcp) группы konto нет ни в PRM, ни в tools, ни в вызовах", async () => {
  const prm = await (await fetch(`${gw.url}/.well-known/oauth-protected-resource`)).json();
  assert.ok(!prm.scopes_supported.some((s) => s.startsWith("konto:")));
  const tok = at({ scope: "opora:read konto:read konto:admin" });
  assert.ok(!(await list(tok)).some((n) => n.startsWith("konto_")));
  const r = await call(tok, "konto_admin_stats", {});
  assert.equal(r.structuredContent.error, "unknown_tool");
});

test("/app/mcp: PRM по /.well-known/oauth-protected-resource/app/mcp; только opora+fithilf; konto_* неизвестен; product_not_enabled → connect_url", async () => {
  const g = await appStart();
  const r0 = await post(g.url, null, "initialize", {});
  assert.equal(r0.status, 401);
  assert.equal(r0.headers.get("www-authenticate"), 'Bearer resource_metadata="https://innovatoor.de/.well-known/oauth-protected-resource/app/mcp"');
  const prm = await (await fetch(`${g.url}/.well-known/oauth-protected-resource/app/mcp`)).json();
  assert.equal(prm.resource, APP_RES);
  assert.ok(prm.scopes_supported.includes("opora:read") && !prm.scopes_supported.some((s) => s.startsWith("lingua:") || s.startsWith("konto:")));
  const tok = at({ aud: APP_RES, iss: "https://innovatoor.de", sub: "user-app", scope: "opora:read fit:workouts:read konto:read lingua:read" });
  const names = await namesOf(g, tok);
  assert.ok(names.some((n) => n.startsWith("opora_")) && names.some((n) => n.startsWith("fithilf_")));
  assert.ok(!names.some((n) => n.startsWith("konto_") || n.startsWith("lingua_")));
  assert.equal((await post(g.url, tok, "tools/call", { name: "konto_profile_get", arguments: {} })).json.result.structuredContent.error, "unknown_tool");
  // токен админского ресурса не подходит (aud)
  assert.equal((await post(g.url, owner({ scope: "opora:read" }), "tools/list", {})).status, 401);
  // ядро отказало обмену: продукт не включён (MCP_REQUIRE_ENTITLEMENT)
  reset();
  const tok2 = at({ aud: APP_RES, iss: "https://innovatoor.de", sub: "user-app2", scope: "opora:read fit:workouts:read" }); // свежий gid — без кэша обмена
  st.noProduct.add("user-app2");
  const e = (await post(g.url, tok2, "tools/call", { name: "fithilf_week_plan", arguments: {} })).json.result;
  assert.equal(e.isError, true);
  assert.equal(e.structuredContent.error, "product_not_enabled");
  assert.equal(e.structuredContent.connect_url, "https://innovatoor.de/konto/products", "ссылка в кабинет, а не в приложение");
  st.noProduct.clear();
});
