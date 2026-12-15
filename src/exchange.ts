import { createHash } from "node:crypto";
import { APPS, type AppName, type Principal, scopesOf } from "./resource.js";

/**
 * Клиент RFC 8693 token exchange на Vestora ID (контракт: pochva-core/docs/mcp-gateway-contract.md §2).
 * Меняет access-токен пользователя на JWT приложения (aud=opora|fithilf|lingua, TTL 60 с).
 * Токены в логи не пишем; в ошибках только код ответа AS.
 */

export class ExchangeError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly description?: string,
  ) {
    super(`token exchange: ${code}${description ? ` (${description})` : ""}`);
  }
}

export interface StepUpRef {
  confirmationId: string;
  operationHash: string;
}

export interface ExchangeRequest {
  principal: Principal;
  app: AppName;
  /** Только эти scope (с префиксом); по умолчанию — все scope токена этой группы. */
  scopes?: string[];
  stepUp?: StepUpRef;
  /** true — пропустить кэш (повтор после 401 приложения). */
  fresh?: boolean;
}

interface Entry {
  token: string;
  expiresAt: number;
}

export interface ExchangeOptions {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /** Макс. время жизни записи кэша, сек; 0 — кэш выключен. */
  cacheMaxSec: number;
  fetchFn?: typeof fetch;
  now?: () => number;
}

const SAFETY_MS = 15_000;

export class ExchangeClient {
  private cache = new Map<string, Entry>();
  private inflight = new Map<string, Promise<string>>();
  private fetchFn: typeof fetch;
  private now: () => number;

  constructor(private readonly o: ExchangeOptions) {
    this.fetchFn = o.fetchFn ?? fetch;
    this.now = o.now ?? Date.now;
  }

  /** Ключ кэша: gid+sub+audience+scope (gid — чтобы разные подключения одного пользователя не делили токен). */
  static key(p: Pick<Principal, "gid" | "sub">, app: AppName, scopes: string[]): string {
    return createHash("sha256").update([p.gid, p.sub, app, [...scopes].sort().join(" ")].join("|")).digest("hex");
  }

  /** Пустой набор scope у группы — обмен бессмысленен: вызывающий проверяет заранее. */
  async token(r: ExchangeRequest): Promise<string> {
    const scopes = r.scopes ?? scopesOf(r.principal, r.app);
    if (scopes.length === 0) throw new ExchangeError("insufficient_scope", 403, "no scopes for app");
    // Step-up токен одноразовый (подтверждение гасится при обмене): не кэшируем и не склеиваем.
    const cacheable = !r.stepUp && this.o.cacheMaxSec > 0;
    const key = ExchangeClient.key(r.principal, r.app, scopes);
    if (cacheable && !r.fresh) {
      const hit = this.cache.get(key);
      if (hit && hit.expiresAt > this.now()) return hit.token;
      const pending = this.inflight.get(key);
      if (pending) return pending;
    }
    const run = this.doExchange(r, scopes).then((res) => {
      if (cacheable) {
        // Не дольше exp access-токена, не дольше лимита, и с запасом до exp самого exchanged-JWT.
        const ttl = Math.min(res.expiresIn * 1000 - SAFETY_MS, this.o.cacheMaxSec * 1000, r.principal.exp * 1000 - this.now());
        if (ttl > 0) this.cache.set(key, { token: res.token, expiresAt: this.now() + ttl });
        else this.cache.delete(key);
      }
      return res.token;
    });
    if (cacheable) {
      this.inflight.set(key, run);
      run.then(
        () => this.inflight.delete(key),
        () => this.inflight.delete(key),
      );
    }
    return run;
  }

  invalidate(p: Pick<Principal, "gid" | "sub">, app: AppName, scopes: string[]): void {
    this.cache.delete(ExchangeClient.key(p, app, scopes));
  }

  private async doExchange(r: ExchangeRequest, scopes: string[]): Promise<{ token: string; expiresIn: number }> {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: r.principal.rawToken,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      audience: APPS[r.app]?.aud ?? r.app,
      scope: scopes.join(" "),
    });
    if (r.stepUp) {
      body.set("confirmation_id", r.stepUp.confirmationId);
      body.set("operation_hash", r.stepUp.operationHash);
    }
    let res: Response;
    try {
      res = await this.fetchFn(this.o.tokenUrl, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${this.o.clientId}:${this.o.clientSecret}`).toString("base64")}`,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ExchangeError("exchange_unavailable", 503);
    }
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* не JSON */
    }
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : `http_${res.status}`;
      const desc = typeof data.error_description === "string" ? data.error_description : undefined;
      throw new ExchangeError(code, res.status, desc);
    }
    if (typeof data.access_token !== "string") throw new ExchangeError("bad_exchange_response", 502);
    const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 60;
    return { token: data.access_token, expiresIn };
  }
}

/** Префикс scope → без префикса, если приложению нужно; здесь только для справки/тестов. */
export function stripPrefix(scope: string, app: AppName): string {
  const prefix = APPS[app]?.prefix;
  return prefix && scope.startsWith(prefix) ? scope.slice(prefix.length) : scope;
}

/** Канонический JSON: ключи отсортированы рекурсивно (для operation_hash). */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}

/** operation_hash = sha256(gid|sub|tool|canonical_json(args без confirmation_id и client_request_id)), hex64. */
export function operationHash(p: Pick<Principal, "gid" | "sub">, tool: string, args: Record<string, unknown>): string {
  const { confirmation_id: _c, client_request_id: _r, ...rest } = args;
  return createHash("sha256").update(`${p.gid}|${p.sub}|${tool}|${canonicalJson(rest)}`).digest("hex");
}
