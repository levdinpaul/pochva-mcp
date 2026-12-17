import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Отдельные напоминания на время (задача 9004): opora_reminder_list / _add / _delete.
 * Тонкие обёртки над Bearer-маршрутами opora-core `/api/reminders` (withApi → RLS, scope).
 * В ядре напоминание — строка notifications с fire_at в будущем (kind='scheduled'); в срок планировщик
 * показывает его в ленте уведомлений и шлёт push. Удаление — мягкая отмена (scope opora:delete).
 */
type Client = Pick<typeof core, "get" | "post" | "del">;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const uuid = (what: string) => z.string().uuid().describe(what);
const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$/i;

export const REMINDERS_READ_TOOLS = ["opora_reminder_list"];
export const REMINDERS_DELETE_TOOLS = ["opora_reminder_delete"];

export function registerRemindersTools(server: Pick<McpServer, "registerTool">, client: Client = core): void {
  server.registerTool(
    "opora_reminder_list",
    {
      title: "Напоминания",
      description:
        "Отдельные напоминания пользователя «напомни мне в …» (созданные opora_reminder_add). status: pending — ждут срабатывания (по умолчанию, ближайшие сверху), fired — уже сработали, cancelled — отменены, all — все. " +
        "У каждого: id, text, at (UTC), at_local (по Берлину), status, task_id / event_id (привязка), read. Автоматические напоминания о событиях и сроках — opora_notification_list.",
      inputSchema: {
        status: z.enum(["pending", "fired", "cancelled", "all"]).optional().describe("Какие показать (по умолчанию pending)"),
        limit: z.number().int().min(1).max(200).optional().describe("Сколько вернуть (по умолчанию 50)"),
      },
    },
    async (a) => ok(await client.get(`/api/reminders${query({ status: a.status, limit: a.limit })}`)),
  );

  server.registerTool(
    "opora_reminder_add",
    {
      title: "Создать напоминание",
      description:
        "Напоминание на конкретное время: в срок придёт уведомление в Опоре и push. at — ISO-время; БЕЗ пояса понимается как время Европа/Берлин (2026-12-18T18:00), с поясом — как указано (…Z, +01:00). Только будущее, не дальше 3 лет. " +
        "Необязательная привязка: task_id ИЛИ event_id (id из opora_list / opora_plan); если задача к сроку выполнена или удалена — напоминание не сработает. " +
        "Для дела со временем, которое должно случиться (встреча, врач), лучше событие (opora_add) — о нём Опора напомнит сама.",
      inputSchema: {
        text: z.string().trim().min(1).max(500).describe("Текст напоминания"),
        at: z.string().regex(ISO, "ISO-время, напр. 2026-12-18T18:00").describe("Когда напомнить: ISO, без пояса = Europe/Berlin"),
        task_id: uuid("id задачи для привязки (необязательно)").optional(),
        event_id: uuid("id события для привязки (необязательно)").optional(),
      },
    },
    async (a) => {
      if (a.task_id && a.event_id) throw new Error("привязка — либо task_id, либо event_id");
      const body: Record<string, unknown> = { text: a.text, at: a.at };
      if (a.task_id) body.task_id = a.task_id;
      if (a.event_id) body.event_id = a.event_id;
      return ok(await client.post("/api/reminders", body));
    },
  );

  server.registerTool(
    "opora_reminder_delete",
    {
      title: "Отменить напоминание",
      description:
        "Отменить ждущее напоминание (мягко: статус cancelled, запись остаётся, push не придёт). id — из opora_reminder_list. Только по просьбе пользователя; confirm=true обязателен. " +
        "Уже сработавшее или отменённое — ответ cancelled:false с already, это не ошибка.",
      inputSchema: {
        id: uuid("id напоминания (UUID из opora_reminder_list)"),
        confirm: z.literal(true).describe("true — пользователь подтвердил отмену"),
      },
    },
    async ({ id }) => ok(await client.del(`/api/reminders/${enc(id)}`)),
  );
}
