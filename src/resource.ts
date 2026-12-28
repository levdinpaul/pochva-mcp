import type { Express, Request, Response } from "express";
import { GW, type DownstreamGroupDef } from "./config.js";
import { RemoteJwks, verifyRs256 } from "./jwt.js";

/**
 * Resource server (RFC 9728 / RFC 6750) единого MCP Vestora. Собственного OAuth нет:
 * authorization server — Vestora ID (pochva-core), здесь только проверка access-токенов и PRM.
 */

/** Копия каталога scope ядра (pochva-core `src/lib/mcp-scopes.ts`); тест сверяет с `scopes_supported` AS. */
const BASE_CATALOG: readonly string[] = [
  "opora:read", "opora:write", "opora:delete",
  "fit:profile:read", "fit:workouts:read", "fit:health:read", "fit:workouts:write", "fit:plans:write",
  "fit:results:write", "fit:goals:write", "fit:data:delete", "fit:settings:write",
  "lingua:read", "lingua:write", "lingua:delete",
];

/** Группа шлюза: opora (локальные инструменты) или имя downstream-группы (fithilf, lingua, bridge…). */
export type AppName = string;

/** Реестр групп: префикс scope в токене пользователя и audience token exchange. */
export interface AppDef {
  prefix: string;
  aud: string;
  downstream?: DownstreamGroupDef;
}

/** Реестр: opora + включённые downstream-группы (выключенная группа → scopesOf пусто, инструменты не видны). */
export function buildApps(defs: readonly DownstreamGroupDef[], groups: readonly string[] = []): Record<AppName, AppDef> {
  const out: Record<AppName, AppDef> = { opora: { prefix: "opora:", aud: "opora" } };
  // konto — локальная группа кабинета (задача 9691): инструменты konto_* внутри шлюза, данные — через API ядра (aud=konto)
  if (groups.includes("konto")) out.konto = { prefix: "konto:", aud: "konto" };
  for (const d of defs) out[d.name] = { prefix: d.scopePrefix, aud: d.aud, downstream: d };
  return out;
}
export const APPS: Record<AppName, AppDef> = buildApps(GW.downstream, GW.groups);

/** Scope локальной группы konto (задача 9691): konto:admin — только владелец (ядро проверяет ещё раз). */
export const KONTO_SCOPES: readonly string[] = ["konto:read", "konto:write", "konto:admin"];

/** Каталог шлюза: базовый + scope дополнительных групп (MCP_DOWNSTREAM_EXTRA) + konto, если группа включена. */
export const SCOPE_CATALOG: readonly string[] = [...new Set([...BASE_CATALOG, ...(GW.groups.includes("konto") ? KONTO_SCOPES : []), ...GW.downstream.flatMap((d) => d.scopes ?? [])])];

/** Scope включённых групп (для PRM scopes_supported): innovatoor.de/mcp без lingua:*. */
export function enabledScopes(groups: readonly string[] = GW.groups, apps: Record<AppName, AppDef> = APPS, catalog: readonly string[] = SCOPE_CATALOG): string[] {
  const prefixes = groups.map((g) => apps[g]?.prefix).filter((x): x is string => Boolean(x));
  return catalog.filter((s) => prefixes.some((p) => s.startsWith(p)));
}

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
  const prefix = APPS[app]?.prefix;
  return prefix ? p.scopes.filter((s) => s.startsWith(prefix)) : [];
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

/** Заявленный aud без проверки подписи — только чтобы выбрать, какой из двух адресов проверять. */
function claimsAudience(token: string, audience: string): boolean {
  try {
    const aud = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"))?.aud;
    return Array.isArray(aud) ? aud.includes(audience) : aud === audience;
  } catch {
    return false;
  }
}

/** Адрес, по которому пришёл запрос (по Host): основной или зеркало на втором домене. */
export interface Site {
  resource: string;
  issuer: string;
  prmUrl: string;
}

export function siteFor(host: string | undefined, mirror: string = GW.mirrorResource): Site {
  if (mirror) {
    const u = new URL(mirror);
    if ((host ?? "").trim().toLowerCase().replace(/:\d+$/, "") === u.hostname) {
      return { resource: mirror, issuer: u.origin, prmUrl: `${u.origin}/.well-known/oauth-protected-resource${u.pathname}` };
    }
  }
  return { resource: GW.resource, issuer: GW.issuer, prmUrl: prmUrl() };
}

/** Проверка `Authorization: Bearer <access-токен Vestora ID>`: подпись, iss, aud=resource, typ=at+jwt, exp, scope. */
export async function authenticate(header: string | undefined): Promise<AuthResult> {
  if (!header || !/^Bearer\s+\S+$/i.test(header)) return { ok: false, reason: "no_token", hadToken: false };
  const token = header.replace(/^Bearer\s+/i, "").trim();
  // Токен зеркала принимается только с issuer своего домена — основной список issuer не расширяется.
  const mirror = GW.mirrorResource && claimsAudience(token, GW.mirrorResource) ? GW.mirrorResource : "";
  const r = await verifyRs256(token, { issuer: mirror ? new URL(mirror).origin : expectedIssuer(token), audience: mirror || GW.resource, typ: "at+jwt", jwks: getJwks() });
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
export function wwwAuthenticate(hadToken: boolean, host?: string): string {
  const base = `Bearer resource_metadata="${siteFor(host).prmUrl}"`;
  return hadToken ? `${base}, error="invalid_token"` : base;
}

/** Protected Resource Metadata (RFC 9728). */
export function protectedResourceMetadata(host?: string): Record<string, unknown> {
  const site = siteFor(host);
  return {
    resource: site.resource,
    authorization_servers: [site.issuer],
    scopes_supported: enabledScopes(),
    bearer_methods_supported: ["header"],
    resource_name: GW.resourceName,
  };
}

export function mountResourceMetadata(app: Express): void {
  const h = (req: Request, res: Response): void => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(protectedResourceMetadata(req.headers?.host));
  };
  app.get("/.well-known/oauth-protected-resource", h);
  app.get("/.well-known/oauth-protected-resource/mcp", h);
  app.get("/.well-known/oauth-protected-resource/app/mcp", h); // пользовательский MCP innovatoor.de/app/mcp (задача 9691)
}
