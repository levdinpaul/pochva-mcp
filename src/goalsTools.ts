import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Инструменты Vestora Goals: цели, этапы, привычки, показатели, учёт времени, история переносов, обзор.
 * Тонкие обёртки над /api/goals/** и /api/tasks/:id/{time,due-history} opora-core: RLS, проверки ввода,
 * отсутствие двойного счёта и флаг GOALS_ENABLED — в ядре. Здесь — форма аргументов и маршрут.
 *
 * Обзор (opora_goal_review) включает FitHilf/Lingua ТОЛЬКО если у подключения есть скоуп на чтение этих
 * приложений (fit:workouts:read / lingua:read): ядро видит лишь opora-скоупы, поэтому sources задаёт шлюз.
 */
type Client = Pick<typeof core, "get" | "post" | "patch" | "del">;
export type GoalSources = { fit: boolean; lingua: boolean };

/** Какие внешние приложения можно включать в обзор целей по скоупам подключения. */
export function goalSourcesFromScopes(scopes: readonly string[]): GoalSources {
  return { fit: scopes.includes("fit:workouts:read"), lingua: scopes.includes("lingua:read") };
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const UUID = z.string().uuid();
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "дата YYYY-MM-DD");
const AREA = z.enum(["business", "finance", "health", "learning", "family", "growth"]);
const WORK_KIND = z.enum(["development", "sales", "marketing", "admin", "learning", "communication", "other"]);
const METRIC_KEY = z.enum(["manual", "opora.tasks_done", "opora.practice_ticks", "time.minutes", "hub.fit.workout", "hub.lingua.lesson", "hub.lingua.vocab_review"]);
const HUB_CODE = z.enum(["fit.workout", "fit.habit_checkin", "lingua.lesson", "lingua.vocab_review"]);

export function registerGoalsTools(server: Pick<McpServer, "registerTool">, client: Client = core, sources: GoalSources = { fit: false, lingua: false }): void {
  server.registerTool(
    "opora_goal_list",
    {
      title: "Цели",
      description:
        "Список целей пользователя (Vestora Goals) с прогрессом. По умолчанию активные и на паузе; status — один статус, all=true — все, включая архив. " +
        "progress.pct есть ТОЛЬКО у измеримой цели с данными; null означает «нет данных», а не 0 %. У качественной цели прогресс — этапы (milestones: done/total/overdue). " +
        "pace (behind/on_track/ahead) — сравнение с равномерным планом, это расчёт, а не оценка человека.",
      inputSchema: {
        status: z.enum(["active", "paused", "done", "archived"]).optional().describe("Только этот статус"),
        all: z.boolean().optional().describe("true — все цели, включая выполненные и архив"),
      },
    },
    async ({ status, all }) => ok(await client.get(`/api/goals${query({ status, all: all ? "1" : undefined })}`)),
  );

  server.registerTool(
    "opora_goal_get",
    {
      title: "Цель подробно",
      description:
        "Одна цель: показатели с текущим значением (state=no_data — данных нет), этапы-задачи Опоры, привязанные привычки, правила приложений " +
        "(fit.workout, lingua.lesson …), время по задачам цели, история изменений (без текстов). id — из opora_goal_list.",
      inputSchema: { id: UUID.describe("id цели") },
    },
    async ({ id }) => ok(await client.get(`/api/goals/${enc(id)}`)),
  );

  server.registerTool(
    "opora_goal_save",
    {
      title: "Создать или изменить цель",
      description:
        "Без id — новая цель (нужны title и area). С id — правка только переданных полей; смена статуса — status. " +
        "Создавайте цель только по просьбе пользователя и не дублируйте: сначала посмотрите opora_goal_list. " +
        "area: business (бизнес), finance, health, learning (учёба/языки), family, growth (саморазвитие). horizon: d30/d90/y1/custom (custom требует due_on). " +
        "kind: qualitative (прогресс по этапам) или quantitative (по показателям — добавьте через opora_goal_metric).",
      inputSchema: {
        id: UUID.optional().describe("id цели для правки; без него — создание"),
        title: z.string().min(1).max(200).optional().describe("Формулировка цели"),
        area: AREA.optional(),
        priority: z.enum(["high", "normal", "low"]).optional(),
        horizon: z.enum(["d30", "d90", "y1", "custom"]).optional(),
        starts_on: DATE.optional(),
        due_on: DATE.optional(),
        kind: z.enum(["qualitative", "quantitative"]).optional(),
        status: z.enum(["active", "paused", "done", "archived"]).optional(),
        note: z.string().max(2000).optional().describe("Зачем эта цель, критерий «сделано»"),
        parent_goal_id: UUID.nullable().optional().describe("Родительская цель (подцель); null — снять"),
        level: z
          .enum(["life", "strategic", "tactical", "operational", "project"])
          .nullable()
          .optional()
          .describe("Уровень на карте целей: life (цель жизни), strategic, tactical, operational, project; null — считать по сроку"),
      },
    },
    async ({ id, ...rest }) => ok(id ? await client.patch(`/api/goals/${enc(id)}`, rest) : await client.post("/api/goals", rest)),
  );

  server.registerTool(
    "opora_goal_link",
    {
      title: "Привязать к цели",
      description:
        "Связать с целью то, что уже есть в Опоре и приложениях (action=link) или снять связь (action=unlink). Один объект — одна цель, поэтому ничего не считается дважды. " +
        "type=event — событие/термин Опоры (event_id; у серии цель получает вся серия). type=task — задача Опоры как этап (task_id; milestone=false — просто относится к цели, без этапа). type=practice — привычка (practice_id). " +
        "type=rule — все факты приложения такого вида идут в цель (code: fit.workout, fit.habit_checkin, lingua.lesson, lingua.vocab_review). " +
        "type=fact — один конкретный факт (source, item_id, occurrence YYYY-MM-DD); явная привязка сильнее правила. Связи личные: видны только владельцу, даже у семейных задач. " +
        "id задач — из opora_list/opora_plan; не выдумывайте.",
      inputSchema: {
        action: z.enum(["link", "unlink"]),
        type: z.enum(["task", "event", "practice", "rule", "fact"]),
        goal_id: UUID.optional().describe("id цели (обязателен для link)"),
        task_id: UUID.optional(),
        milestone: z.boolean().optional().describe("Для type=task: этап цели (по умолчанию true)"),
        practice_id: UUID.optional(),
        event_id: UUID.optional().describe("Для type=event"),
        code: HUB_CODE.optional().describe("Для type=rule"),
        source: z.enum(["fit", "lingua"]).optional().describe("Для type=fact"),
        item_id: z.string().max(200).optional().describe("Для type=fact"),
        occurrence: DATE.optional().describe("Для type=fact: дата факта"),
      },
    },
    async ({ action, goal_id, ...body }) => {
      if (action === "link") {
        if (!goal_id) throw new Error("goal_id: обязателен для link");
        return ok(await client.post(`/api/goals/${enc(goal_id)}/links`, body));
      }
      // Связь однозначна по объекту (один объект — одна цель), goal_id не нужен; без него ядро всё равно проверит владельца.
      return ok(await client.del(`/api/goals/${enc(goal_id ?? "-")}/links`, body));
    },
  );

  server.registerTool(
    "opora_goal_metric",
    {
      title: "Показатель цели",
      description:
        "action=add — новый показатель цели (goal_id, title, target, baseline?, unit?, metric_key). Автоматические metric_key: opora.tasks_done (закрытые задачи цели), " +
        "opora.practice_ticks (отметки привязанных привычек), time.minutes (записанное время), hub.fit.workout / hub.lingua.lesson / hub.lingua.vocab_review (дни с фактом в приложении). " +
        "manual — значение вводит человек: action=value (metric_id, value, on_date?) — ТОЛЬКО то число, которое назвал пользователь, не оценивайте сами. " +
        "action=delete — удалить показатель (metric_id) вместе с его значениями, только по явной просьбе.",
      inputSchema: {
        action: z.enum(["add", "value", "delete"]),
        goal_id: UUID.optional(),
        metric_id: UUID.optional(),
        title: z.string().max(120).optional(),
        metric_key: METRIC_KEY.optional(),
        target: z.number().optional(),
        baseline: z.number().optional(),
        unit: z.string().max(20).optional(),
        better: z.enum(["up", "down"]).optional(),
        value: z.number().optional(),
        on_date: DATE.optional(),
        note: z.string().max(300).optional(),
      },
    },
    async ({ action, goal_id, metric_id, value, on_date, note, ...m }) => {
      if (action === "add") {
        if (!goal_id) throw new Error("goal_id: обязателен для add");
        return ok(await client.post(`/api/goals/${enc(goal_id)}/metrics`, m));
      }
      if (!metric_id) throw new Error("metric_id: обязателен");
      if (action === "value") return ok(await client.post(`/api/goals/metrics/${enc(metric_id)}/values`, { value, on_date, note }));
      return ok(await client.del(`/api/goals/metrics/${enc(metric_id)}`));
    },
  );

  server.registerTool(
    "opora_time_add",
    {
      title: "Записать время по задаче",
      description:
        "Записать, сколько минут ушло на задачу Опоры (1–720), и вид работы: development, sales, marketing, admin, learning, communication, other. " +
        "Только со слов пользователя («час на смету по заказчику X») — не придумывайте время. Время задачи идёт в цель, к которой привязана задача.",
      inputSchema: {
        task_id: UUID,
        minutes: z.number().int().min(1).max(720),
        work_kind: WORK_KIND.optional().describe("По умолчанию other"),
        on_date: DATE.optional().describe("По умолчанию сегодня (Europe/Berlin)"),
      },
    },
    async ({ task_id, ...b }) => ok(await client.post(`/api/tasks/${enc(task_id)}/time`, b)),
  );

  server.registerTool(
    "opora_time_list",
    {
      title: "Время по задаче",
      description: "Записи времени по задаче: минуты, дата, вид работы, источник (manual/timer/mcp).",
      inputSchema: { task_id: UUID },
    },
    async ({ task_id }) => ok(await client.get(`/api/tasks/${enc(task_id)}/time`)),
  );

  server.registerTool(
    "opora_task_due_history",
    {
      title: "История переносов задачи",
      description:
        "Как менялся срок задачи: каждая запись — старый и новый срок, когда и откуда (app/mcp/system), плюс сводка (сколько раз отложена, на сколько дней). " +
        "История ведётся с момента включения функции — более ранних переносов в ней нет.",
      inputSchema: { task_id: UUID },
    },
    async ({ task_id }) => ok(await client.get(`/api/tasks/${enc(task_id)}/due-history`)),
  );

  server.registerTool(
    "opora_goal_review",
    {
      title: "Обзор целей и результатов",
      description:
        "Сводка за неделю (7 дней) или месяц (30 дней) для анализа: facts — что реально произошло (закрытые задачи по сферам и целям, отметки привычек, время по видам работы, " +
        "переносы, просрочки, факты FitHilf/Lingua — только дни с занятием, без весов и баллов); coverage — насколько полны данные (coverage=no_scope — у подключения нет доступа " +
        "к приложению, not_connected — приложение не присылает данные, no_data — за период пусто); gaps — чего не хватает для выводов. " +
        "Отвечая, разделяйте ФАКТЫ и ваши РЕКОМЕНДАЦИИ; отсутствие данных не считайте нулём и не делайте выводов там, где coverage неполное.",
      inputSchema: { period: z.enum(["week", "month"]).optional().describe("По умолчанию week") },
    },
    async ({ period }) => {
      const src = [sources.fit ? "fit" : null, sources.lingua ? "lingua" : null].filter(Boolean).join(",");
      return ok(await client.get(`/api/goals/review${query({ period: period ?? "week", sources: src || undefined })}`));
    },
  );

  server.registerTool(
    "opora_goal_delete",
    {
      title: "Удалить цель",
      description:
        "НЕОБРАТИМО удалить цель вместе с её показателями, значениями и связями. Задачи, привычки и время по задачам остаются. " +
        "Обычно достаточно status=archived через opora_goal_save — удаляйте только по явной просьбе пользователя. Требует подтверждения человеком.",
      inputSchema: { id: UUID.describe("id цели") },
    },
    async ({ id }) => ok(await client.del(`/api/goals/${enc(id)}`)),
  );
}
