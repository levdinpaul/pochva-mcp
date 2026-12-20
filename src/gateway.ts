import { z } from "zod";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import { CONFIG, GW } from "./config.js";
import { CoreError, createCoreClient } from "./coreClient.js";
import { gatewayInstructions } from "./instructions.js";
import { ExchangeClient, ExchangeError, operationHash } from "./exchange.js";
import {
  Downstream,
  DownstreamError,
  DownstreamUnauthorized,
  STEP_UP_DOWNSTREAM_TOOLS,
  appOfTool,
  movedToolUrl,
  pickSafe,
  type DownstreamApp,
  type ToolDef,
  type ToolResult,
} from "./downstream.js";
import { APPS, type AppName, type Principal, scopesOf } from "./resource.js";
import { STEP_UP_LOCAL_TOOLS, registerTools, toolMeta } from "./tools.js";
import { STEP_UP_KONTO_TOOLS, isKontoTool, kontoToolMeta, registerKontoTools } from "./kontoTools.js";
import { goalSourcesFromScopes } from "./goalsTools.js";
import { isMailTool, mailToolMeta, registerMailTools } from "./mailTools.js";

/**
 * Gateway-режим: MCP-сервер на запрос пользователя. Локальные инструменты Опоры (opora_*) вызывают API ядра
 * с exchanged-JWT, fithilf_ и lingua_ проксируются в приложения. tools/list фильтруется по scope токена.
 */

export interface GatewayDeps {
  exchange: ExchangeClient;
  downstream: Downstream;
}

const SENSITIVE = /(eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*)|(Bearer\s+\S+)/g;
/** Маскирует JWT и Bearer-значения в произвольной строке (логи и тексты ошибок). */
export function redact(s: string): string {
  return s.replace(SENSITIVE, "[redacted]");
}

const STEP_UP_ARG = { confirmation_id: z.string().min(1).max(200).optional().describe("id подтверждения пользователя (после confirmation_required)") };

/** Тексты для модели по кодам ошибок. */
function hint(code: string, data: Record<string, unknown>): string {
  const url = typeof data.connect_url === "string" ? ` Ссылка: ${data.connect_url}` : "";
  switch (code) {
    case "account_not_linked":
      return `У пользователя нет аккаунта в этом приложении. Попросите его один раз войти в приложение через Vestora и повторите.${url}`;
    case "product_not_enabled":
      return `Продукт не включён у пользователя.${url}`;
    case "insufficient_scope":
      return "Разрешений токена недостаточно для этого действия. Пользователь может расширить доступ в Vestora (Konto → Подключённые приложения).";
    case "invalid_grant":
      return "Доступ отозван или истёк. Попросите пользователя переподключить коннектор.";
    case "confirmation_required":
      return `Нужно подтверждение пользователя: откройте ${String(data.confirm_url ?? "ссылку подтверждения")}, затем повторите вызов с теми же аргументами и confirmation_id=${String(data.confirmation_id ?? "")}.`;
    case "confirmation_mismatch":
      return "Аргументы не совпадают с подтверждённой операцией. Запросите новое подтверждение.";
    case "not_found":
      return "Запись не найдена.";
    case "app_unavailable":
      return "Приложение временно недоступно. Повторите позже.";
    case "moved":
      return `Опора и FitHilf переехали в Innovatoor и здесь больше не работают. Попросите пользователя подключить новый коннектор ${String(data.moved_to ?? "")} (Claude: Settings → Connectors → Add custom connector; ChatGPT — так же) и войти аккаунтом Innovatoor — данные и аккаунт те же. Lingua остаётся в этом коннекторе.`;
    default:
      return typeof data.message === "string" ? data.message : code;
  }
}

export function errResult(code: string, data: Record<string, unknown> = {}): ToolResult {
  const structured: Record<string, unknown> = { ...pickSafe(data), error: code };
  structured.message = hint(code, structured);
  return { isError: true, content: [{ type: "text", text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
}

const DEFAULT_CONNECT: Record<AppName, string> = Object.fromEntries([
  ["opora", GW.oporaConnectUrl],
  ["konto", GW.kontoConnectUrl],
  ...GW.downstream.filter((d) => d.connectUrl).map((d) => [d.name, d.connectUrl as string]),
]);

/** initialize.instructions: по включённым группам + пометка MCP_NOTICE (вычисляется один раз). */
const INSTRUCTIONS_TEXT = gatewayInstructions({
  title: GW.serverTitle,
  groups: GW.groups,
  notice: GW.notice,
  prefixes: Object.fromEntries(GW.downstream.map((d) => [d.name, d.toolPrefixes])),
});

/** Любая ошибка вызова → понятный isError-результат (не 500). Токены в тексте маскируются. */
export function toErrorResult(e: unknown, app: AppName): ToolResult {
  if (e instanceof ExchangeError) {
    if (e.code === "invalid_grant" || e.code === "invalid_token") return errResult("invalid_grant");
    if (e.code === "invalid_scope" || e.code === "insufficient_scope") return errResult("insufficient_scope");
    if (e.code.startsWith("confirmation_")) return errResult(e.code);
    // оплата/пробный период (MCP_REQUIRE_ENTITLEMENT в ядре, innovatoor.de/app/mcp): продукт не включён → ссылка в кабинет
    if (e.code === "product_not_enabled") return errResult("product_not_enabled", { connect_url: GW.kontoConnectUrl });
    if (e.code === "exchange_unavailable") return errResult("app_unavailable");
    return errResult("exchange_failed", { message: "Не удалось получить доступ к приложению (ошибка шлюза)." });
  }
  if (e instanceof CoreError) {
    const code = e.code ?? (e.status === 404 ? "not_found" : e.status === 403 ? "insufficient_scope" : `core_${e.status}`);
    const data: Record<string, unknown> = { ...pickSafe(e.data), message: redact(e.message) };
    if ((code === "account_not_linked" || code === "product_not_enabled") && !data.connect_url) data.connect_url = DEFAULT_CONNECT[app];
    return errResult(code, e.code ? data : { message: data.message });
  }
  if (e instanceof DownstreamError) {
    const data = { ...e.data };
    if ((e.code === "account_not_linked" || e.code === "product_not_enabled") && !data.connect_url) data.connect_url = DEFAULT_CONNECT[app];
    return errResult(e.code, data);
  }
  if (e instanceof DownstreamUnauthorized) return errResult("app_unauthorized", { message: "Приложение отклонило токен шлюза." });
  return errResult("tool_error", { message: redact((e as Error)?.message ?? "ошибка") });
}

interface Collected {
  name: string;
  /** Группа: opora или konto — какой audience обменивать и какие scope проверять. */
  app?: "opora" | "konto";
  config: { title?: string; description?: string; inputSchema?: Record<string, z.ZodTypeAny>; annotations?: Record<string, unknown> };
  handler: (args: Record<string, unknown>, extra: unknown) => Promise<ToolResult>;
}

/** Собрать локальные инструменты Опоры (с клиентом ядра на токене пользователя). */
function collectLocal(p: Principal, client: ReturnType<typeof createCoreClient>): Map<string, Collected> {
  const reg = new Map<string, Collected>();
  const collector = {
    registerTool: ((name: string, config: Collected["config"], handler: Collected["handler"]) => {
      reg.set(name, { name, config, handler });
    }) as never,
  };
  registerTools(collector, { client, withMeta: true, goalSources: goalSourcesFromScopes(p.scopes) });
  registerMailTools(collector, client); // «Почта», только чтение (задача 9522) — src/mailTools.ts
  return reg;
}

/** Локальные инструменты группы konto (кабинет Innovatoor, задача 9691): клиент ядра с токеном aud=konto. */
function collectKonto(client: ReturnType<typeof createCoreClient>): Map<string, Collected> {
  const reg = new Map<string, Collected>();
  registerKontoTools({ registerTool: ((name: string, config: Collected["config"], handler: Collected["handler"]) => void reg.set(name, { name, app: "konto", config, handler })) as never }, client);
  return reg;
}

/** Метаданные локального инструмента: konto_* — kontoTools, opora_mail_* — mailTools, остальное (opora_*) — tools.ts. */
const metaOf = (name: string): { scopes: string[] } => (isKontoTool(name) ? kontoToolMeta(name) : isMailTool(name) ? mailToolMeta(name) : toolMeta(name));
const isStepUpLocal = (name: string): boolean => STEP_UP_LOCAL_TOOLS.has(name) || STEP_UP_KONTO_TOOLS.has(name);

function localCore(p: Principal, deps: GatewayDeps, stepUp?: { confirmationId: string; operationHash: string }, app: "opora" | "konto" = "opora") {
  return createCoreClient({
    baseUrl: CONFIG.coreBaseUrl,
    token: (fresh) => deps.exchange.token({ principal: p, app, fresh: Boolean(fresh), stepUp }),
    retryOn401: !stepUp,
  });
}

function hasScopes(p: Principal, need: string[]): boolean {
  return need.every((s) => p.scopes.includes(s));
}

function jsonSchemaOf(shape: Record<string, z.ZodTypeAny>): Record<string, unknown> {
  const js = toJsonSchemaCompat(z.object(shape) as never) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

function withConfirmationProp(schema: Record<string, unknown>): Record<string, unknown> {
  const props = { ...((schema.properties as Record<string, unknown> | undefined) ?? {}) };
  if (!props.confirmation_id) props.confirmation_id = { type: "string", description: STEP_UP_ARG.confirmation_id.description };
  return { ...schema, type: "object", properties: props };
}

/** Создать запрос подтверждения в ядре (step-up Опоры/Lingua). */
async function createConfirmation(p: Principal, tool: string, hash: string, args: Record<string, unknown>, fetchFn: typeof fetch): Promise<ToolResult> {
  const summary = redact(`${tool} ${JSON.stringify(args)}`).slice(0, 300);
  let res: Response;
  try {
    res = await fetchFn(`${CONFIG.coreBaseUrl}/api/internal/mcp/confirmations`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${GW.clientId}:${GW.clientSecret}`).toString("base64")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ subject_token: p.rawToken, tool, operation_hash: hash, summary }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return errResult("app_unavailable");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = typeof data.error === "string" ? data.error : res.status === 401 ? "invalid_grant" : "confirmation_failed";
    return errResult(code, data);
  }
  const id = String(data.confirmation_id ?? data.public_id ?? data.id ?? "");
  const url = String(data.confirm_url ?? (id ? `${new URL(GW.resource).origin}/konto/confirm/${id}` : ""));
  return errResult("confirmation_required", { confirmation_id: id, confirm_url: url, expires_at: data.expires_at, summary });
}

export function buildGatewayServer(p: Principal, deps: GatewayDeps, fetchFn: typeof fetch = fetch): Server {
  const server = new Server({ name: GW.serverName, title: GW.serverTitle, version: "0.3.0", websiteUrl: GW.websiteUrl, icons: GW.icons }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS_TEXT });
  // Группа opora выключена (MCP_GROUPS) — локальных инструментов нет.
  const local = GW.groups.includes("opora") ? collectLocal(p, localCore(p, deps)) : new Map<string, Collected>();
  if (GW.groups.includes("konto")) for (const [k, v] of collectKonto(localCore(p, deps, undefined, "konto"))) local.set(k, v);

  const downstreamTools = async (app: DownstreamApp): Promise<ToolDef[]> => {
    const scopes = scopesOf(p, app);
    if (scopes.length === 0) return [];
    try {
      const tools = await deps.downstream.listTools(app, () => deps.exchange.token({ principal: p, app }), [...scopes].sort().join(" "));
      return tools
        .filter((t) => appOfTool(t.name) === app)
        .map((t) => (STEP_UP_DOWNSTREAM_TOOLS.has(t.name) ? { ...t, inputSchema: withConfirmationProp(t.inputSchema ?? { type: "object" }) } : t));
    } catch (e) {
      console.log(JSON.stringify({ ts: new Date().toISOString(), event: "mcp.downstream_list_failed", app, error: redact((e as Error).message) }));
      return [];
    }
  };

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools: ToolDef[] = [];
    for (const t of local.values()) {
      const m = metaOf(t.name);
      if (!hasScopes(p, m.scopes)) continue;
      const stepUp = isStepUpLocal(t.name);
      const schema = jsonSchemaOf(t.config.inputSchema ?? {});
      tools.push({
        name: t.name,
        title: t.config.title,
        description: t.config.description,
        inputSchema: stepUp ? withConfirmationProp(schema) : schema,
        annotations: t.config.annotations,
      });
    }
    const remote = await Promise.all(GW.downstream.map((d) => downstreamTools(d.name)));
    return { tools: [...tools, ...remote.flat()] } as never;
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const app = appOfTool(name);
    const moved = app ? null : movedToolUrl(name);
    if (moved) return errResult("moved", { moved_to: moved, app: name.startsWith("opora_") ? "opora" : "fithilf" }) as never;
    if (!app) return errResult("unknown_tool", { message: `Неизвестный инструмент ${name}` }) as never;
    try {
      const out = app === "opora" || app === "konto" ? await callLocal(p, deps, local, name, args, fetchFn) : await callDownstream(p, deps, app, name, args, fetchFn);
      return out as never;
    } catch (e) {
      return toErrorResult(e, app) as never;
    }
  });

  return server;
}

async function stepUpGate(p: Principal, tool: string, args: Record<string, unknown>, fetchFn: typeof fetch): Promise<{ stop: ToolResult } | { cnf: { confirmationId: string; operationHash: string } }> {
  const hash = operationHash(p, tool, args);
  const cid = typeof args.confirmation_id === "string" ? args.confirmation_id : "";
  if (!cid) return { stop: await createConfirmation(p, tool, hash, args, fetchFn) };
  return { cnf: { confirmationId: cid, operationHash: hash } };
}

async function callLocal(p: Principal, deps: GatewayDeps, local: Map<string, Collected>, name: string, args: Record<string, unknown>, fetchFn: typeof fetch): Promise<ToolResult> {
  const t = local.get(name);
  if (!t) return errResult("unknown_tool", { message: `Неизвестный инструмент ${name}` });
  const need = metaOf(name).scopes;
  if (!hasScopes(p, need)) return errResult("insufficient_scope", { required_scopes: need });

  const stepUp = isStepUpLocal(name);
  const shape = { ...(t.config.inputSchema ?? {}), ...(stepUp ? STEP_UP_ARG : {}) };
  const parsed = z.object(shape).safeParse(args);
  if (!parsed.success) {
    return errResult("invalid_arguments", { message: `Неверные аргументы: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 400)}` });
  }
  const { confirmation_id: _c, ...handlerArgs } = parsed.data as Record<string, unknown>;
  if (!stepUp) return t.handler(handlerArgs, {});

  const gate = await stepUpGate(p, name, args, fetchFn);
  if ("stop" in gate) return gate.stop;
  // Другой набор клиентов ядра: с step-up-токеном (одноразовое подтверждение гасится при обмене).
  if (t.app === "konto") return collectKonto(localCore(p, deps, gate.cnf, "konto")).get(name)!.handler(handlerArgs, {});
  const reg = new Map<string, Collected>();
  registerTools({ registerTool: ((n: string, c: Collected["config"], h: Collected["handler"]) => void reg.set(n, { name: n, config: c, handler: h })) as never }, { client: localCore(p, deps, gate.cnf), withMeta: true, goalSources: goalSourcesFromScopes(p.scopes) });
  return reg.get(name)!.handler(handlerArgs, {});
}

async function callDownstream(p: Principal, deps: GatewayDeps, app: DownstreamApp, name: string, args: Record<string, unknown>, fetchFn: typeof fetch): Promise<ToolResult> {
  const scopes = scopesOf(p, app);
  if (scopes.length === 0) return errResult("insufficient_scope", { message: `Нет разрешений на ${app}`, required_scopes: [`${APPS[app]?.prefix ?? `${app}:`}*`] });
  if (STEP_UP_DOWNSTREAM_TOOLS.has(name)) {
    const gate = await stepUpGate(p, name, args, fetchFn);
    if ("stop" in gate) return gate.stop;
    return deps.downstream.callTool(app, () => deps.exchange.token({ principal: p, app, stepUp: gate.cnf }), name, args);
  }
  return deps.downstream.callTool(app, (fresh) => deps.exchange.token({ principal: p, app, fresh }), name, args);
}

/**
 * Предварительная проверка гранта до запуска транспорта: если exchange отвечает invalid_grant/invalid_token
 * (грант отозван), вызывающий отвечает HTTP 401. Результат кэшируется в ExchangeClient, лишнего хопа нет.
 * Возвращает 'revoked' | null. Step-up и инструменты без scope не проверяются.
 */
export async function preflight(p: Principal, body: unknown, deps: GatewayDeps): Promise<"revoked" | null> {
  const m = body as { method?: unknown; params?: { name?: unknown } } | null;
  if (!m || Array.isArray(body) || m.method !== "tools/call" || typeof m.params?.name !== "string") return null;
  const name = m.params.name;
  const app = appOfTool(name);
  if (!app || isStepUpLocal(name) || STEP_UP_DOWNSTREAM_TOOLS.has(name)) return null;
  if ((app === "opora" || app === "konto") && (metaOf(name).scopes.length === 0 || !hasScopes(p, metaOf(name).scopes))) return null;
  if (scopesOf(p, app).length === 0) return null;
  try {
    await deps.exchange.token({ principal: p, app });
  } catch (e) {
    if (e instanceof ExchangeError && (e.code === "invalid_grant" || e.code === "invalid_token")) return "revoked";
  }
  return null;
}
