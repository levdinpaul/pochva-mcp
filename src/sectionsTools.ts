import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Разделы «Уведомления», «Фото и чеки», «Настройки» (prompt-9003). Тонкие обёртки над Bearer-маршрутами
 * opora-core (withApi → RLS, scope). Удалений нет; загрузки файлов нет; байты фото/чеков не отдаются —
 * только метаданные и ссылка (открывается владельцу во вошедшем браузере).
 * Автонапоминания строятся сами от времени событий и сроков, «за сколько предупредить» — настройки
 * (opora_settings_update). Отдельные напоминания на время — src/remindersTools.ts (задача 9004).
 */
type Client = Pick<typeof core, "get" | "post" | "patch">;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const uuid = (what: string) => z.string().uuid().describe(what);

export const SECTIONS_READ_TOOLS = [
  "opora_notification_list",
  "opora_photo_list",
  "opora_photo_get",
  "opora_receipt_list",
  "opora_receipt_get",
  "opora_settings_get",
];

export function registerSectionsTools(server: Pick<McpServer, "registerTool">, client: Client = core): void {
  // ── Уведомления ──
  server.registerTool(
    "opora_notification_list",
    {
      title: "Уведомления",
      description:
        "Лента уведомлений Опоры (свежие сверху): напоминания о событиях, сроках задач и документов, платежах. " +
        "У каждого: id, kind, title, body, fire_at, read (прочитано), active (напоминание ещё актуально), event_id. Плюс unread — сколько непрочитанных. " +
        "Только чтение, ничего не помечает.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe("Сколько вернуть (по умолчанию 50)"),
        unread_only: z.boolean().optional().describe("true — только непрочитанные"),
      },
    },
    async (a) => ok(await client.get(`/api/notifications${query({ limit: a.limit, unread_only: a.unread_only })}`)),
  );

  server.registerTool(
    "opora_notification_read",
    {
      title: "Отметить уведомление прочитанным",
      description:
        "Отметить уведомление прочитанным (id из opora_notification_list) или все сразу (all=true). Уведомления не удаляются. Передайте ЛИБО id, ЛИБО all=true.",
      inputSchema: {
        id: uuid("id уведомления (UUID из opora_notification_list)").optional(),
        all: z.literal(true).optional().describe("true — отметить прочитанными все"),
      },
    },
    async ({ id, all }) => {
      if ((id ? 1 : 0) + (all ? 1 : 0) !== 1) throw new Error("передайте либо id, либо all=true");
      return ok(await client.post("/api/notifications/read", all ? { all: true } : { id }));
    },
  );

  // ── Фото и чеки ──
  server.registerTool(
    "opora_photo_list",
    {
      title: "Фото",
      description:
        "Список фото пользователя (свежие сверху): id, filename, mime, size (байт), createdAt и file_url — ссылка, которая открывается пользователю во вошедшем браузере. " +
        "Сами файлы через MCP не передаются; загрузки нет.",
      inputSchema: {
        limit: z.number().int().min(1).max(500).optional().describe("Сколько вернуть (по умолчанию 50)"),
      },
    },
    async (a) => ok(await client.get(`/api/photos/meta${query({ limit: a.limit })}`)),
  );

  server.registerTool(
    "opora_photo_get",
    {
      title: "Фото: метаданные",
      description: "Метаданные одного фото и ссылка file_url (без байтов файла). id — из opora_photo_list.",
      inputSchema: { id: uuid("id фото (UUID из opora_photo_list)") },
    },
    async ({ id }) => ok(await client.get(`/api/photos/meta/${enc(id)}`)),
  );

  server.registerTool(
    "opora_receipt_list",
    {
      title: "Чеки",
      description:
        "Чеки покупок (свежие сверху): id, merchant (магазин), purchased_on, total (евро), items_count, parse_status (распознан ли), image_url — ссылка на фото чека. " +
        "Позиции и связанные траты — opora_receipt_get. Только чтение; загрузки нет.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe("Сколько вернуть (по умолчанию 40)"),
      },
    },
    async (a) => ok(await client.get(`/api/receipt${query({ limit: a.limit })}`)),
  );

  server.registerTool(
    "opora_receipt_get",
    {
      title: "Чек целиком",
      description:
        "Один чек: шапка (магазин, дата, сумма), позиции (name_orig, name_local, qty, price), операции бюджета, созданные из чека, и image_url (ссылка, без байтов). id — из opora_receipt_list.",
      inputSchema: { id: uuid("id чека (UUID из opora_receipt_list)") },
    },
    async ({ id }) => ok(await client.get(`/api/receipt/${enc(id)}`)),
  );

  // ── Настройки ──
  server.registerTool(
    "opora_settings_get",
    {
      title: "Настройки",
      description:
        "Все настройки Опоры пользователя: language (язык аккаунта — только чтение, меняется в Konto), timezone, default_scope (личное/семейное по умолчанию), has_family_space, display_name, " +
        "reminders: lead_minutes (за сколько минут до события напоминать), lead_days (за сколько дней до срока задачи/документа), web_push (push-уведомления вкл.), push_content (показывать текст в push). " +
        "Пароли, e-mail, токены, оплата сюда не входят.",
      inputSchema: {},
    },
    async () => ok(await client.get("/api/settings")),
  );

  server.registerTool(
    "opora_settings_update",
    {
      title: "Изменить настройки",
      description:
        "Изменить безопасные настройки — ТОЛЬКО по просьбе пользователя. Передавайте лишь меняемые поля. " +
        "default_scope: personal|family; lead_minutes: напр. [1440,120] — за сутки и за 2 часа до события; lead_days: напр. [14,7,1] — до срока; web_push / push_content: true|false. " +
        "Язык, имя, e-mail, пароль, оплата здесь не меняются. Возвращает настройки после изменения.",
      inputSchema: {
        default_scope: z.enum(["personal", "family"]).optional().describe("Куда по умолчанию класть новые задачи/события"),
        lead_minutes: z.array(z.number().int().min(1).max(43_200)).min(1).max(10).optional().describe("Минуты до события для напоминаний"),
        lead_days: z.array(z.number().int().min(1).max(365)).min(1).max(10).optional().describe("Дни до срока задачи/документа"),
        web_push: z.boolean().optional().describe("Включить/выключить push-уведомления"),
        push_content: z.boolean().optional().describe("Показывать ли текст напоминания в push (false — только «есть напоминание»)"),
      },
    },
    async (a) => {
      const body = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      if (Object.keys(body).length === 0) throw new Error("нечего менять: передайте хотя бы одно поле");
      return ok(await client.patch("/api/settings", body));
    },
  );
}
