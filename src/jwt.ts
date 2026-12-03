import { createHmac, createPublicKey, timingSafeEqual, verify, type KeyObject } from "node:crypto";

/**
 * Минимальный HS256 JWT — только то, что нужно нам (свой эмитент = свой верификатор).
 * Никакой внешней либы: меньше supply-chain-поверхности для рубежа auth.
 * Жёстко фиксируем alg=HS256 при верификации — защита от alg-confusion (none/RS↔HS).
 */

function b64urlJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
}

export function signJwt(payload: Record<string, unknown>, key: string): string {
  const head = b64urlJson({ alg: "HS256", typ: "JWT" });
  const body = b64urlJson(payload);
  const data = `${head}.${body}`;
  const sig = createHmac("sha256", key).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyJwt(token: string, key: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts;

  // Подпись проверяем ДО парсинга тела, без утечки по времени.
  const expected = createHmac("sha256", key).update(`${head}.${body}`).digest("base64url");
  const got = Buffer.from(sig, "utf8");
  const exp = Buffer.from(expected, "utf8");
  if (got.length !== exp.length || !timingSafeEqual(got, exp)) return null;

  let header: unknown;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!header || (header as { alg?: string }).alg !== "HS256") return null;

  const exp2 = payload.exp;
  if (typeof exp2 === "number" && Math.floor(Date.now() / 1000) > exp2) return null;
  return payload;
}

// ── RS256 + JWKS: access-токены Vestora ID (gateway-режим) ─────────────────────────────────────
// Без внешних библиотек, как и HS256 выше: alg жёстко RS256, typ/iss/aud/exp проверяются здесь.

export interface Jwk {
  kty?: string;
  kid?: string;
  n?: string;
  e?: string;
  [k: string]: unknown;
}

/** Набор ключей из JWKS URL: кэш по kid, повторная загрузка при неизвестном kid (не чаще раза в 30 с). */
export class RemoteJwks {
  private keys = new Map<string, KeyObject>();
  private loadedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 10 * 60_000,
    private readonly minRefreshMs = 30_000,
  ) {}

  private async load(): Promise<void> {
    const res = await this.fetchFn(this.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`JWKS ${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const next = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (jwk.kty !== "RSA" || !jwk.kid) continue;
      try {
        next.set(jwk.kid, createPublicKey({ key: jwk as never, format: "jwk" }));
      } catch {
        /* битый ключ пропускаем */
      }
    }
    this.keys = next;
    this.loadedAt = this.now();
  }

  private refresh(): Promise<void> {
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async get(kid: string): Promise<KeyObject | null> {
    const stale = this.now() - this.loadedAt > this.ttlMs;
    if (stale || (!this.keys.has(kid) && this.now() - this.loadedAt > this.minRefreshMs)) {
      try {
        await this.refresh();
      } catch (e) {
        if (!this.keys.has(kid)) throw e; // нет ключа и нет JWKS — отказ (не «пропускаем»)
      }
    }
    return this.keys.get(kid) ?? null;
  }
}

export interface VerifyOptions {
  issuer: string;
  audience: string;
  typ: string;
  jwks: RemoteJwks;
  now?: () => number;
  /** Допуск на рассинхрон часов, сек. */
  skewSec?: number;
}

export type VerifyResult = { ok: true; claims: Record<string, unknown> } | { ok: false; reason: string };

/** Проверка RS256 JWT: подпись по JWKS, typ, iss, aud, exp/nbf. Причина отказа — для лога, не для клиента. */
export async function verifyRs256(token: string, o: VerifyOptions): Promise<VerifyResult> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return { ok: false, reason: "malformed" };
  let header: { alg?: unknown; typ?: unknown; kid?: unknown };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (header.alg !== "RS256") return { ok: false, reason: "alg" };
  if (typeof header.typ !== "string" || header.typ.toLowerCase() !== o.typ.toLowerCase()) return { ok: false, reason: "typ" };
  if (typeof header.kid !== "string") return { ok: false, reason: "kid" };
  let key: KeyObject | null;
  try {
    key = await o.jwks.get(header.kid);
  } catch {
    return { ok: false, reason: "jwks_unavailable" };
  }
  if (!key) return { ok: false, reason: "unknown_kid" };
  const okSig = verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  if (!okSig) return { ok: false, reason: "signature" };

  const nowSec = Math.floor((o.now ?? Date.now)() / 1000);
  const skew = o.skewSec ?? 5;
  if (claims.iss !== o.issuer) return { ok: false, reason: "iss" };
  const aud = claims.aud;
  if (!(aud === o.audience || (Array.isArray(aud) && aud.includes(o.audience)))) return { ok: false, reason: "aud" };
  if (typeof claims.exp !== "number" || nowSec > claims.exp + skew) return { ok: false, reason: "exp" };
  if (typeof claims.nbf === "number" && nowSec + skew < claims.nbf) return { ok: false, reason: "nbf" };
  if (typeof claims.sub !== "string" || !claims.sub) return { ok: false, reason: "sub" };
  return { ok: true, claims };
}
