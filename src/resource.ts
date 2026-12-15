import type { Express, Request, Response } from "express";
import { GW } from "./config.js";
import { RemoteJwks, verifyRs256 } from "./jwt.js";

/**
 * Resource server (RFC 9728 / RFC 6750) единого MCP Vestora. Собственного OAuth нет:
 * authorization server — Vestora ID (pochva-core), здесь только проверка access-токенов и PRM.
 */

/** Копия каталога scope ядра (pochva-core `src/lib/mcp-scopes.ts`); тест сверяет с `scopes_supported` AS. */
export const SCOPE_CATALOG: readonly string[] = [
  "opora:read", "opora:write", "opora:delete",
  "fit:profile:read", "fit:workouts:read", "fit:health:read", "fit:workouts:write", "fit:plans:write",
  "fit:results:write", "fit:goals:write", "fit:data:delete", "fit:settings:write",
  "lingua:read", "lingua:write", "lingua:delete",
];

export type AppName = "opora" | "fithilf" | "lingua";
/** Префикс scope в токене пользователя и audience приложения. */
export const APPS: Record<AppName, { prefix: string }> = {
  opora: { prefix: "opora:" },
  fithilf: { prefix: "fit:" },
  lingua: { prefix: "lingua:" },
};

export interface Principal {
  sub: string;
  gid: string;
  clientId: string;
  scopes: string[];
  rawToken: string;
  /** exp access-токена, сек (кэш exchange не живёт дольше). */
  exp: number;
}

/** Scope токена, относящиеся к приложению (с префиксом, как в каталоге). */
export function scopesOf(p: Pick<Principal, "scopes">, app: AppName): string[] {
  return p.scopes.filter((s) => s.startsWith(APPS[app].prefix));
}

let jwks: RemoteJwks | null = null;
export function setJwks(j: RemoteJwks | null): void {
  jwks = j;
}
function getJwks(): RemoteJwks {
  jwks ??= new RemoteJwks(GW.jwksUrl);
  return jwks;
}

/**
 * Какой iss ждать: заявленный в токене, если он в списке GW.issuers, иначе основной (verifyRs256 откажет «iss»).
 * Подпись, aud, typ, exp проверяются как раньше; при пустом VESTORA_ID_ISSUERS список = [основной].
 */
export function expectedIssuer(token: string, issuers: readonly string[] = GW.issuers): string {
  try {
    const iss = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"))?.iss;
    if (typeof iss === "string" && issuers.includes(iss)) return iss;
  } catch {
    /* битый токен — verifyRs256 вернёт malformed */
  }
  return GW.issuer;
}

export type AuthResult = { ok: true; principal: Principal } | { ok: false; reason: string; hadToken: boolean };

/** Проверка `Authorization: Bearer <access-токен Vestora ID>`: подпись, iss, aud=resource, typ=at+jwt, exp, scope. */
export async function authenticate(header: string | undefined): Promise<AuthResult> {
  if (!header || !/^Bearer\s+\S+$/i.test(header)) return { ok: false, reason: "no_token", hadToken: false };
  const token = header.replace(/^Bearer\s+/i, "").trim();
  const r = await verifyRs256(token, { issuer: expectedIssuer(token), audience: GW.resource, typ: "at+jwt", jwks: getJwks() });
  if (!r.ok) return { ok: false, reason: r.reason, hadToken: true };
  const c = r.claims;
  if (typeof c.gid !== "string" || !c.gid) return { ok: false, reason: "gid", hadToken: true };
  const scope = typeof c.scope === "string" ? c.scope : "";
  // Неизвестные scope отбрасываем: токен «может» только то, что есть в каталоге.
  const scopes = scope.split(/\s+/).filter((s) => SCOPE_CATALOG.includes(s));
  return {
    ok: true,
    principal: {
      sub: c.sub as string,
      gid: c.gid,
      clientId: typeof c.client_id === "string" ? c.client_id : "",
      scopes,
      rawToken: token,
      exp: c.exp as number,
    },
  };
}

/** URL PRM для WWW-Authenticate: origin ресурса + /.well-known/oauth-protected-resource. */
export function prmUrl(): string {
  return GW.prmUrl || `${new URL(GW.resource).origin}/.well-known/oauth-protected-resource`;
}

/** Значение WWW-Authenticate для 401 (RFC 6750 + RFC 9728). */
export function wwwAuthenticate(hadToken: boolean): string {
  const base = `Bearer resource_metadata="${prmUrl()}"`;
  return hadToken ? `${base}, error="invalid_token"` : base;
}

/** Protected Resource Metadata (RFC 9728). */
export function protectedResourceMetadata(): Record<string, unknown> {
  return {
    resource: GW.resource,
    authorization_servers: [GW.issuer],
    scopes_supported: [...SCOPE_CATALOG],
    bearer_methods_supported: ["header"],
    resource_name: "Vestora MCP",
  };
}

export function mountResourceMetadata(app: Express): void {
  const h = (_req: Request, res: Response): void => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(protectedResourceMetadata());
  };
  app.get("/.well-known/oauth-protected-resource", h);
  app.get("/.well-known/oauth-protected-resource/mcp", h);
}
