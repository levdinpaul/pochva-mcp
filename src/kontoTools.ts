import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { core } from "./coreClient.js";

/**
 * Группа konto (задача 9691): инструменты кабинета Innovatoor для админского MCP innovatoor.de/mcp. Локальные, как opora_*:
 * шлюз только описывает tool и пересылает {tool, args} на POST /api/internal/konto-mcp ядра с exchanged-JWT (aud=konto).
 * Вся логика, проверка владельца для admin и step-up (cnf_op) — в ядре (src/lib/konto-mcp-core.ts); в ответах нет паролей и токенов.
 */
type Core = Pick<typeof core, "post">;
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });

export const KONTO_PATH = "/api/internal/konto-mcp";

/** scope (с префиксом группы), аннотации и step-up по имени инструмента. */
export interface KontoToolMeta {
  scopes: string[];
  readOnly: boolean;
  destructive: boolean;
  stepUp: boolean;
}
const META: Record<string, KontoToolMeta> = {
  konto_profile_get: { scopes: ["konto:read"], readOnly: true, destructive: false, stepUp: false },
  konto_products_list: { scopes: ["konto:read"], readOnly: true, destructive: false, stepUp: false },
  konto_apps_list: { scopes: ["konto:read"], readOnly: true, destructive: false, stepUp: false },
  konto_sessions_list: { scopes: ["konto:read"], readOnly: true, destructive: false, stepUp: false },
  konto_app_revoke: { scopes: ["konto:write"], readOnly: false, destructive: true, stepUp: true },
  konto_admin_users_list: { scopes: ["konto:admin"], readOnly: true, destructive: false, stepUp: false },
  konto_admin_user_get: { scopes: ["konto:admin"], readOnly: true, destructive: false, stepUp: false },
  konto_admin_stats: { scopes: ["konto:admin"], readOnly: true, destructive: false, stepUp: false },
  konto_admin_entitlement_set: { scopes: ["konto:admin"], readOnly: false, destructive: true, stepUp: true },
};
export const KONTO_TOOL_NAMES: readonly string[] = Object.keys(META);
export const STEP_UP_KONTO_TOOLS: ReadonlySet<string> = new Set(Object.entries(META).filter(([, m]) => m.stepUp).map(([n]) => n));
export const isKontoTool = (name: string): boolean => Object.hasOwn(META, name);
export function kontoToolMeta(name: string): KontoToolMeta {
  return META[name] ?? { scopes: ["konto:admin"], readOnly: false, destructive: false, stepUp: false }; // неизвестное — закрыто
}

export function registerKontoTools(server: Pick<McpServer, "registerTool">, client: Core): void {
  const call = async (tool: string, args: Record<string, unknown> = {}) => ok(await client.post(KONTO_PATH, { tool, args }));
  const reg = (name: string, title: string, description: string, inputSchema: Record<string, z.ZodTypeAny>) => {
    const m = kontoToolMeta(name);
    server.registerTool(
      name,
      { title, description, inputSchema, annotations: { readOnlyHint: m.readOnly, destructiveHint: m.destructive } } as never,
      (async (a: Record<string, unknown>) => call(name, a)) as never,
    );
  };

  reg("konto_profile_get", "Мой профиль Innovatoor", "Профиль владельца подключения: логин, e-mail, имя, язык. Без паролей и токенов.", {});
  reg("konto_products_list", "Мои продукты", "Права на продукты (opora, fit, lingua): статус, тариф (plan: free/gift/trial), источник, срок (until), active — действует ли сейчас.", {});
  reg("konto_apps_list", "Подключённые приложения", "Подключённые MCP-приложения (ChatGPT, Claude и т.п.): id гнезда доступа, имя, MCP-адрес, разрешения, когда подключено и использовано.", {});
  reg("konto_sessions_list", "Мои сессии", "Активные сессии входа в кабинет: время входа и срок. Без идентификаторов сессий.", {});
  reg(
    "konto_app_revoke",
    "Отозвать подключённое приложение",
    "Отозвать доступ приложения по id из konto_apps_list. Необратимо для этого подключения (придётся подключать заново), поэтому требует подтверждения человеком: покажите confirm_url из ответа, после подтверждения повторите ТОТ ЖЕ вызов с confirmation_id. Отзыв самого этого подключения оборвёт текущий разговор.",
    { grant_id: z.string().uuid().describe("id подключения из konto_apps_list"), confirmation_id: z.string().min(1).max(200).optional().describe("id подтверждения (после confirmation_required)") },
  );
  reg(
    "konto_admin_users_list",
    "Админ: список пользователей",
    "Пользователи Innovatoor (только владелец): id, e-mail, логин, имя, источник регистрации, подтверждён ли e-mail, дата регистрации, активные продукты. Поиск q — по e-mail, логину, имени (подстрока).",
    { q: z.string().max(100).optional().describe("Подстрока для поиска"), limit: z.number().int().min(1).max(100).optional().describe("Сколько записей (по умолчанию 20)"), offset: z.number().int().min(0).max(100000).optional().describe("Смещение") },
  );
  reg("konto_admin_user_get", "Админ: карточка пользователя", "Подробности по пользователю (только владелец): профиль без паролей, права на продукты (status/plan/source/until), число активных сессий и подключений MCP.", {
    user_id: z.string().uuid().describe("id из konto_admin_users_list"),
  });
  reg("konto_admin_stats", "Админ: статистика", "Сводка кабинета (только владелец): число пользователей (всего, за 7 и 30 дней), подтверждённые e-mail, активные сессии и подключения MCP, активные права по продуктам, число пробных и подаренных.", {});
  reg(
    "konto_admin_entitlement_set",
    "Админ: подарок или пробный период",
    "Выдать или отключить право на продукт пользователю (только владелец). plan=gift — подарок (days не задан = бессрочно), plan=trial — пробный период (days обязателен, 1..3650). active=false отключает право. Требует подтверждения человеком: покажите confirm_url, после подтверждения повторите ТОТ ЖЕ вызов с confirmation_id.",
    {
      user_id: z.string().uuid().describe("id пользователя"),
      product: z.enum(["opora", "lingua", "fit", "phone"]).describe("Продукт (phone — телефония, только выдача админом)"),
      plan: z.enum(["gift", "trial"]).describe("gift — подарок, trial — пробный период"),
      days: z.number().int().min(1).max(3650).optional().describe("Срок в днях; для trial обязателен"),
      active: z.boolean().optional().describe("false — отключить право (по умолчанию true)"),
      confirmation_id: z.string().min(1).max(200).optional().describe("id подтверждения (после confirmation_required)"),
    },
  );
}
