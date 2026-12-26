import http from "node:http";
import https from "node:https";
import { GW } from "./config.js";
import { APPS, type AppName } from "./resource.js";

/**
 * Прокси tools/list и tools/call в FitHilf (POST /mcp/gw) и Lingua (POST /api/internal/mcp).
 * Оба приложения принимают exchanged-JWT (Bearer) и говорят JSON-RPC 2.0 с MCP-методами.
 * Ошибки приложений (confirmation_required, account_not_linked, insufficient_scope) пробрасываются
 * в MCP-результат (isError + structuredContent.error), а не превращаются в HTTP 500.
 */

/** Имя включённой downstream-группы (fithilf, lingua, …; см. GW.downstream). */
export type DownstreamApp = AppName;

export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface ToolResult {
  content: Array<{ type: string; text?: string; [k: string]: unknown }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  [k: string]: unknown;
}

/** Приложение отклонило токен (401): вызывающий может повторить с новым exchange. */
export class DownstreamUnauthorized extends Error {
  constructor(readonly app: DownstreamApp) {
    super(`${app}: 401`);
  }
}

/** Инструменты downstream-групп с подтверждением человеком (из конфига групп; включённые группы). */
export const STEP_UP_DOWNSTREAM_TOOLS: ReadonlySet<string> = new Set(GW.downstream.flatMap((d) => d.stepUpTools ?? []));

/**
 * Группа инструмента по префиксу имени — только среди ВКЛЮЧЁННЫХ групп (MCP_GROUPS); иначе null (unknown_tool).
 * opora_ — локальная группа.
 */
/** Префиксы групп, переехавших на innovatoor.de (шаг 8 фаза 2, задача 1006). */
const MOVED_PREFIXES: ReadonlyArray<[string, string]> = [["opora_", "opora"], ["fithilf_", "fithilf"]];

/**
 * Задача 1006: инструмент выключенной группы opora/fithilf на старом MCP → адрес нового MCP (MCP_MOVED_URL), иначе null.
 * Включённая группа или пустой movedUrl — null (обычная маршрутизация / unknown_tool).
 */
export function movedToolUrl(name: string, groups: readonly string[] = GW.groups, movedUrl: string = GW.movedUrl): string | null {
  if (!movedUrl) return null;
  const hit = MOVED_PREFIXES.find(([p]) => name.startsWith(p));
  return hit && !groups.includes(hit[1]) ? movedUrl : null;
}

export function appOfTool(name: string, groups: readonly string[] = GW.groups, defs = GW.downstream): AppName | null {
  if (name.startsWith("opora_")) return groups.includes("opora") ? "opora" : null;
  if (name.startsWith("konto_")) return groups.includes("konto") ? "konto" : null;
  const d = defs.find((x) => groups.includes(x.name) && x.toolPrefixes.some((p) => name.startsWith(p)));
  return d ? d.name : null;
}

/** Поля ошибки приложения, безопасные для передачи модели. */
const SAFE_KEYS = ["error", "error_description", "message", "connect_url", "confirm_url", "confirmation_id", "summary", "expires_at", "required_scopes", "app", "moved_to"];
export function pickSafe(o: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!o) return out;
  for (const k of SAFE_KEYS) if (o[k] !== undefined && typeof o[k] !== "function") out[k] = o[k];
  return out;
}

function endpoint(app: DownstreamApp): { url: string; headers: Record<string, string> } {
  const d = APPS[app]?.downstream;
  if (!d) throw new DownstreamError("app_unavailable", `${app}: группа не настроена`);
  return { url: d.url, headers: d.host ? { host: d.host } : {} };
}

/** Тело ответа: JSON либо SSE (`data: {...}`). */
function parseRpcBody(text: string, contentType: string): Record<string, unknown> | null {
  const t = text.trim();
  if (!t) return null;
  try {
    if (contentType.includes("text/event-stream")) {
      const line = t.split("\n").find((l) => l.startsWith("data:"));
      return line ? JSON.parse(line.slice(5).trim()) : null;
    }
    return JSON.parse(t);
  } catch {
    return null;
  }
}

type Rpc = { result?: unknown; error?: { code?: number; message?: string; data?: unknown } };

type Post = (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<{ status: number; contentType: string; text: string }>;

/** POST через node:http(s): fetch (undici) не позволяет задать заголовок Host, а FitHilf маршрутизирует по нему. */
const nodePost: Post = (url, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      { method: "POST", headers: { ...headers, "content-length": String(Buffer.byteLength(body)) }, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, contentType: String(res.headers["content-type"] ?? ""), text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  });

async function rpc(app: DownstreamApp, token: string, method: string, params: unknown, post: Post): Promise<Rpc> {
  const ep = endpoint(app);
  let res: { status: number; contentType: string; text: string };
  try {
    res = await post(
      ep.url,
      {
        ...ep.headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      30_000,
    );
  } catch {
    throw new DownstreamError("app_unavailable", `${app} недоступно`);
  }
  if (res.status === 401) throw new DownstreamUnauthorized(app);
  const body = parseRpcBody(res.text, res.contentType);
  if (res.status === 403) {
    const o = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
    throw new DownstreamError(typeof o?.error === "string" ? o.error : "insufficient_scope", `${app}: доступ запрещён`, pickSafe(o));
  }
  if (res.status === 404) throw new DownstreamError("app_unavailable", `${app}: MCP-вход выключен или недоступен`);
  if (res.status >= 500 || !body) throw new DownstreamError("app_unavailable", `${app}: ошибка ответа (${res.status})`);
  return body as Rpc;
}

/** Ошибка транспорта/приложения с кодом для MCP-результата. */
export class DownstreamError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** JSON-RPC error → (code, data) для isError-результата. */
export function rpcErrorToResult(e: NonNullable<Rpc["error"]>): ToolResult {
  const data = e.data && typeof e.data === "object" ? (e.data as Record<string, unknown>) : {};
  const code = typeof data.error === "string" ? data.error : typeof data.code === "string" ? data.code : `rpc_${e.code ?? "error"}`;
  const structured = { ...pickSafe(data), error: code, message: e.message ?? code };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(structured) }], structuredContent: structured };
}

/** isError-результат приложения без structuredContent: достаём код из JSON в тексте (контракт FitHilf/Lingua). */
export function normalizeResult(r: ToolResult): ToolResult {
  if (!r.isError || r.structuredContent) return r;
  const text = r.content?.find((c) => c.type === "text")?.text;
  if (!text) return r;
  try {
    const o = JSON.parse(text);
    if (o && typeof o === "object" && typeof (o as { error?: unknown }).error === "string") {
      return { ...r, structuredContent: pickSafe(o as Record<string, unknown>) };
    }
  } catch {
    /* обычный текст */
  }
  return r;
}

export class Downstream {
  private toolsCache = new Map<string, { at: number; tools: ToolDef[] }>();

  constructor(
    private readonly post: Post = nodePost,
    private readonly now: () => number = Date.now,
    private readonly ttlMs = GW.toolsCacheSec * 1000,
  ) {}

  /** tools/list приложения. Кэш по (app, набор scope): список не зависит от пользователя. */
  async listTools(app: DownstreamApp, token: () => Promise<string>, scopeKey: string): Promise<ToolDef[]> {
    const key = `${app}|${scopeKey}`;
    const hit = this.toolsCache.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.tools;
    const r = await rpc(app, await token(), "tools/list", {}, this.post);
    if (r.error) throw new DownstreamError("app_error", r.error.message ?? "tools/list");
    const tools = ((r.result as { tools?: ToolDef[] } | undefined)?.tools ?? []).filter((t) => t && typeof t.name === "string");
    this.toolsCache.set(key, { at: this.now(), tools });
    return tools;
  }

  /**
   * tools/call. token(fresh) — новый exchange при fresh=true: приложение может отвергать повтор jti,
   * поэтому на 401 один раз повторяем с свежим токеном (отказ случается до выполнения инструмента).
   */
  async callTool(app: DownstreamApp, token: (fresh: boolean) => Promise<string>, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const params = { name, arguments: args };
    let r: Rpc;
    try {
      r = await rpc(app, await token(false), "tools/call", params, this.post);
    } catch (e) {
      if (!(e instanceof DownstreamUnauthorized)) throw e;
      r = await rpc(app, await token(true), "tools/call", params, this.post);
    }
    if (r.error) return rpcErrorToResult(r.error);
    return normalizeResult((r.result ?? { content: [] }) as ToolResult);
  }
}
