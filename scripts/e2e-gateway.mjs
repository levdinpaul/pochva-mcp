#!/usr/bin/env node
// Ручной E2E шлюза vestora-mcp против реального стенда (prompt-9103). НЕ запускается автоматически.
// Путь: PRM → AS metadata → DCR → authorize (человек логинится и даёт согласие) → token → tools/list →
//       по одному read из каждого приложения → revoke → 401.
//
//   E2E_MCP_URL=https://stand.example/mcp E2E_REDIRECT_URI=https://claude.ai/api/mcp/auth_callback \
//     node scripts/e2e-gateway.mjs
//
// Env (значения не печатаются): E2E_MCP_URL (обязателен), E2E_REDIRECT_URI (из allowlist ядра),
// E2E_SCOPE (по умолчанию «opora:read fit:workouts:read lingua:read offline_access»),
// E2E_AUTH_CODE (если уже есть code — пропустить ожидание), E2E_ALLOW_PROD=1 (для vestoralife.de).
// Код авторизации приходит в redirect_uri (claude.ai не отдаст его скрипту): скопируйте параметр code из
// адресной строки после согласия и вставьте в stdin. Токены и секреты в вывод не попадают.

import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const MCP_URL = process.env.E2E_MCP_URL;
if (!MCP_URL) {
  console.error("E2E_MCP_URL не задан");
  process.exit(2);
}
const host = new URL(MCP_URL).hostname;
if (/(^|\.)vestoralife\.de$/.test(host) && process.env.E2E_ALLOW_PROD !== "1") {
  console.error("Это прод-хост: запуск только с E2E_ALLOW_PROD=1 и тестовым пользователем.");
  process.exit(2);
}
const REDIRECT = process.env.E2E_REDIRECT_URI ?? "https://claude.ai/api/mcp/auth_callback";
const SCOPE = process.env.E2E_SCOPE ?? "opora:read fit:workouts:read lingua:read offline_access";

let pass = 0;
let fail = 0;
const check = (name, cond, detail = "") => {
  cond ? pass++ : fail++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const j = async (res) => res.json().catch(() => ({}));

async function mcp(token, method, params) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* SSE */ }
  if (!body) { const l = text.split("\n").find((x) => x.startsWith("data:")); if (l) body = JSON.parse(l.slice(5)); }
  return { status: res.status, headers: res.headers, body };
}

// 1. 401 + PRM
const noAuth = await mcp(null, "tools/list", {});
check("без токена 401", noAuth.status === 401);
const wa = noAuth.headers.get("www-authenticate") ?? "";
const prmUrl = /resource_metadata="([^"]+)"/.exec(wa)?.[1];
check("WWW-Authenticate содержит resource_metadata", Boolean(prmUrl), prmUrl);
const prm = await j(await fetch(prmUrl));
check("PRM: resource == MCP URL", prm.resource === MCP_URL, prm.resource);
const asBase = prm.authorization_servers?.[0];
const meta = await j(await fetch(`${asBase}/.well-known/oauth-authorization-server`));
check("AS metadata: S256 + registration_endpoint", meta.code_challenge_methods_supported?.includes("S256") && Boolean(meta.registration_endpoint));
const missing = (prm.scopes_supported ?? []).filter((s) => !(meta.scopes_supported ?? []).includes(s));
check("scopes_supported шлюза ⊆ AS", missing.length === 0, missing.join(","));

// 2. DCR
const reg = await fetch(meta.registration_endpoint, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ client_name: "vestora-mcp e2e", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
});
const client = await j(reg);
check("DCR 201", reg.status === 201 && Boolean(client.client_id));

// 3. authorize (интерактивно)
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const authUrl = new URL(meta.authorization_endpoint);
Object.entries({ response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT, scope: SCOPE, resource: MCP_URL, code_challenge: challenge, code_challenge_method: "S256", state: randomBytes(8).toString("hex") })
  .forEach(([k, v]) => authUrl.searchParams.set(k, v));
let code = process.env.E2E_AUTH_CODE;
// prompt-9105: автоматический режим — E2E_SESSION_COOKIE="opora_session=<токен тест-пользователя>" (готовит ~/vestora-mcp-enable.sh).
// authorize → (экран согласия) POST /api/id/apps/consent → authorize → code из редиректа. Токен в вывод не попадает.
if (!code && process.env.E2E_SESSION_COOKIE) {
  const cookie = process.env.E2E_SESSION_COOKIE;
  const origin = new URL(authUrl).origin;
  const hop = async (u) => fetch(u, { redirect: "manual", headers: { cookie } });
  let r = await hop(authUrl);
  let loc = r.headers.get("location") ?? "";
  if (loc.includes("/konto/consent")) {
    const next = new URL(loc, origin).searchParams.get("next");
    const cr = await fetch(`${origin}/api/id/apps/consent`, {
      method: "POST",
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({ client_id: client.client_id, next, scopes: SCOPE.split(" ").filter((x) => x !== "offline_access") }),
    });
    const cj = await j(cr);
    check("согласие тест-пользователя (POST /api/id/apps/consent)", cr.status === 200 && cj.ok === true, `HTTP ${cr.status}`);
    r = await hop(new URL(cj.next ?? next, origin));
    loc = r.headers.get("location") ?? "";
  }
  code = loc ? new URL(loc, origin).searchParams.get("code") ?? undefined : undefined;
  check("authorize выдал code (авто-режим)", Boolean(code), loc ? new URL(loc, origin).pathname : `HTTP ${r.status}`);
  if (!code) process.exit(1);
}
if (!code) {
  console.log(`\nОткройте в браузере (тестовый пользователь), дайте согласие:\n${authUrl}\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  code = (await rl.question("Вставьте параметр code из адреса редиректа: ")).trim();
  rl.close();
}

// 4. token
const tokRes = await fetch(meta.token_endpoint, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: MCP_URL }),
});
const tok = await j(tokRes);
check("token 200 + access_token", tokRes.status === 200 && Boolean(tok.access_token));
if (!tok.access_token) process.exit(1);

// 5. tools/list и по одному read
const tl = await mcp(tok.access_token, "tools/list", {});
const names = (tl.body?.result?.tools ?? []).map((t) => t.name);
check("tools/list 200, есть инструменты", tl.status === 200 && names.length > 0, `${names.length} шт.`);
const reads = { opora: "opora_people", fithilf: names.find((n) => n.startsWith("fithilf_") && /plan|profile|workouts/.test(n)), lingua: "lingua_profile_get" };
for (const [app, tool] of Object.entries(reads)) {
  if (!tool || !names.includes(tool)) { console.log(`SKIP  ${app}: инструмент недоступен по scope/списку`); continue; }
  const r = await mcp(tok.access_token, "tools/call", { name: tool, arguments: {} });
  const res = r.body?.result;
  const code2 = res?.structuredContent?.error;
  // account_not_linked тоже «корректный» ответ шлюза: цепочка exchange → приложение работает.
  check(`${app}: ${tool}`, r.status === 200 && (!res?.isError || code2 === "account_not_linked"), code2 ?? "ok");
}

// 6. revoke → 401
const rv = await fetch(meta.revocation_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: tok.refresh_token ?? tok.access_token, client_id: client.client_id }) });
check("revoke 200", rv.status === 200);
const after = await mcp(tok.access_token, "tools/call", { name: "opora_people", arguments: {} });
check("после revoke вызов → 401", after.status === 401, String(after.status));

console.log(`\nИтого: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
