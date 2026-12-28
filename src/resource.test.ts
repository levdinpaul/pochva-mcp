// npm test — список issuer шлюза (перенос на innovatoor.de, шаг 2): VESTORA_ID_ISSUERS.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

process.env.MCP_MODE = "gateway";
process.env.VESTORA_GW_CLIENT_ID ??= "test-gw";
process.env.VESTORA_GW_CLIENT_SECRET ??= "test-secret";
delete process.env.VESTORA_ISSUER;
delete process.env.VESTORA_ID_ISSUERS;
delete process.env.VESTORA_MCP_RESOURCE;

const { GW, issuerList } = await import("./config.js");
const { authenticate, setJwks, expectedIssuer, protectedResourceMetadata, wwwAuthenticate } = await import("./resource.js");

const OLD = "https://vestoralife.de";
const NEW = "https://innovatoor.de";
const RESOURCE = "https://vestoralife.de/mcp";
const KID = "k1";
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
setJwks({ get: async (kid: string) => (kid === KID ? pair.publicKey : null) } as never);

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function at(over: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: OLD, sub: "user-A", aud: RESOURCE, client_id: "c", scope: "opora:read", gid: "g1", jti: randomUUID(), iat: now, exp: now + 600, ...over };
  const data = `${b64({ alg: "RS256", typ: "at+jwt", kid: KID })}.${b64(claims)}`;
  return `${data}.${sign("RSA-SHA256", Buffer.from(data), pair.privateKey).toString("base64url")}`;
}
const bearer = (t: string) => `Bearer ${t}`;

function withIssuers<T>(list: string[], fn: () => Promise<T>): Promise<T> {
  const g = GW as unknown as { issuers: string[] };
  const prev = g.issuers;
  g.issuers = list;
  return fn().finally(() => {
    g.issuers = prev;
  });
}

test("issuerList: пусто/не задано → только основной; дубли, пробелы и / убираются", () => {
  assert.deepEqual(issuerList(OLD, undefined), [OLD]);
  assert.deepEqual(issuerList(OLD, ""), [OLD]);
  assert.deepEqual(issuerList(OLD, " , "), [OLD]);
  assert.deepEqual(issuerList(OLD, `${OLD}, ${NEW}/ ,${NEW}`), [OLD, NEW]);
  assert.deepEqual(issuerList(OLD, NEW), [OLD, NEW]);
});

test("без VESTORA_ID_ISSUERS: конфиг и поведение прежние (только vestoralife.de)", async () => {
  assert.equal(GW.issuer, OLD);
  assert.deepEqual(GW.issuers, [OLD]);
  assert.deepEqual(protectedResourceMetadata().authorization_servers, [OLD]);
  const ok = await authenticate(bearer(at()));
  assert.equal(ok.ok, true);
  const fresh = await authenticate(bearer(at({ iss: NEW })));
  assert.deepEqual(fresh, { ok: false, reason: "iss", hadToken: true });
  assert.equal(expectedIssuer(at({ iss: NEW })), OLD);
});

test("со списком: оба issuer принимаются, чужой — нет; основной в PRM прежний", async () => {
  await withIssuers([OLD, NEW], async () => {
    assert.equal((await authenticate(bearer(at()))).ok, true);
    const r = await authenticate(bearer(at({ iss: NEW })));
    assert.equal(r.ok, true);
    assert.deepEqual(await authenticate(bearer(at({ iss: "https://evil.example" }))), { ok: false, reason: "iss", hadToken: true });
    assert.deepEqual(protectedResourceMetadata().authorization_servers, [OLD]);
  });
});

test("iss из списка не отменяет остальные проверки (aud, подпись)", async () => {
  await withIssuers([OLD, NEW], async () => {
    assert.deepEqual(await authenticate(bearer(at({ iss: NEW, aud: "https://innovatoor.de/mcp" }))), { ok: false, reason: "aud", hadToken: true });
    const forged = at({ iss: NEW }).replace(/\.[^.]+$/, ".AAAA");
    assert.deepEqual(await authenticate(bearer(forged)), { ok: false, reason: "signature", hadToken: true });
    assert.equal(expectedIssuer("garbage"), OLD);
  });
});

test("зеркало на conanta.de (2721): свой aud только со своим issuer, PRM по Host", async () => {
  const g = GW as unknown as { mirrorResource: string };
  const mirror = "https://conanta.de/app/mcp";
  g.mirrorResource = mirror;
  try {
    assert.equal((await authenticate(bearer(at({ aud: mirror, iss: "https://conanta.de" })))).ok, true);
    assert.equal((await authenticate(bearer(at({ aud: mirror, iss: OLD })))).ok, false);
    assert.equal((await authenticate(bearer(at({ aud: RESOURCE, iss: "https://conanta.de" })))).ok, false);
    assert.equal((await authenticate(bearer(at()))).ok, true);
    assert.equal(protectedResourceMetadata("conanta.de").resource, mirror);
    assert.deepEqual(protectedResourceMetadata("conanta.de").authorization_servers, ["https://conanta.de"]);
    assert.equal(protectedResourceMetadata("innovatoor.de").resource, RESOURCE);
    assert.ok(wwwAuthenticate(false, "conanta.de").includes("https://conanta.de/.well-known/oauth-protected-resource/app/mcp"));
  } finally {
    g.mirrorResource = "";
  }
});
