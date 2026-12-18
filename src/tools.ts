import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";
import { registerNotesTools } from "./notesTools.js";
import { registerShoppingTools } from "./shoppingTools.js";
import { SECTIONS_READ_TOOLS, registerSectionsTools } from "./sectionsTools.js";
import { REMINDERS_READ_TOOLS, REMINDERS_DELETE_TOOLS, registerRemindersTools } from "./remindersTools.js";
import { registerDocsTools } from "./docsTools.js";
import { registerRulesTools } from "./rulesTools.js";
import { type GoalSources, registerGoalsTools } from "./goalsTools.js";
import { GROWTH_READ_TOOLS, registerGrowthTools, withDevelopment } from "./growthTools.js";
import { SCHEDULE_READ_TOOLS, registerScheduleTools } from "./scheduleTools.js";

/** Единый формат ответа tool: текстовый блок с JSON от ядра. */
function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

// ── общие поля планирования (prompt-9916) ─────────────────────────────────────
const CATEGORY = z
  .enum(["language_education", "work", "health", "family", "finance", "growth", "documents", "home"])
  .describe(
    "Категория (независима от направления) — выбирайте по смыслу: врач/лечение/спорт→health; немецкий/курсы/экзамен/учёба→language_education; работа/заказчики/проекты→work; платежи/счета/налоги/банк→finance; дети/школа/семья→family; ремонт/квартира/быт→home; справки/паспорт/ведомства→documents; саморазвитие/привычки→growth. Не уверены — спросите пользователя. Если direction не задан, он выводится: language_education→lang, documents→doc, finance→money, family→kids, home→home, work/health/growth→self",
  );
const PLAN_FIELDS = {
  category: CATEGORY.optional(),
  urgent: z.boolean().optional().describe("Срочно (независимо от важности и приоритета)"),
  important: z.boolean().optional().describe("Важно (независимо от срочности)"),
  priority: z.enum(["critical", "high", "normal", "low"]).optional().describe("Приоритет; по умолчанию normal"),
  personal: z
    .boolean()
    .optional()
    .describe("true — в ЛИЧНОЕ пространство (видно только мне); false — в СЕМЕЙНОЕ, только если пользователь прямо так сказал. Не задано — берётся настройка пользователя (по умолчанию личное, см. opora_get_preferences)"),
  people: z
    .union([z.string(), z.array(z.string()).max(20)])
    .nullable()
    .optional()
    .describe("Кому назначено: id или имя человека (или массив). Имя неоднозначно/не найдено — ошибка со списком вариантов, уточните у пользователя. Список — opora_people. [] — снять; не передано — без изменений. Не путать с personal (пространство)"),
};
const RECURRENCE = z
  .object({
    freq: z.enum(["daily", "weekly", "monthly"]),
    interval: z.number().int().min(1).max(999).optional().describe("Каждые N дней/недель/месяцев"),
    by_weekday: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).optional().describe("Только weekly: дни недели"),
    until: z.string().optional().describe("Последняя дата серии YYYY-MM-DD включительно"),
    count: z.number().int().min(1).max(9999).optional().describe("Число вхождений (вместо until)"),
  })
  .describe("Повторение события. Время вхождений — по Europe/Berlin, 09:00 остаётся 09:00 и после перевода часов");
const EXCEPTIONS = z
  .array(
    z.union([
      z.string().describe("YYYY-MM-DD или диапазон YYYY-MM-DD..YYYY-MM-DD"),
      z.object({ date: z.string().optional(), from: z.string().optional(), to: z.string().optional(), reason: z.string().optional() }),
    ]),
  )
  .describe("Исключения серии: даты и диапазоны (каникулы, отпуск, праздники). Добавляются к уже отменённым, ничего не восстанавливают");
const ALLOW_CONFLICT = z
  .boolean()
  .optional()
  .describe("Событие пересекается с другими (вкл. вхождения серий) → по умолчанию НЕ сохраняется, в ответе conflicts. true — сохранить всё равно. Ничего не отменяется автоматически");
const IDEMPOTENCY_KEY = z
  .string()
  .max(200)
  .optional()
  .describe("Ключ идемпотентности: повтор с тем же ключом вернёт существующую запись (status: exists), а не создаст дубль. Без ключа дубль ловится по естественному ключу (событие: заголовок+начало; задача: текст+срок)");

/**
 * Грубый разбор фразы надиктовки денег: сумма (€), тип (доход/расход), категория (после «на»/«за»).
 * Это шейпинг аргумента в структуру /api/money (как switch в opora_add), а не логика ядра —
 * центы, RLS и матч категории живут в opora-core.
 */
function parseMoneyText(text: string): { kind: "income" | "expense"; amount: number | null; category: string | null } {
  const t = text.toLowerCase();
  const income = /(получил|доход|зарплат|аванс|пособи|b[\u00fcu]rgergeld|начислен|вернул|к[эе]шбэк|преми|плюс|\+)/.test(t);
  const m = t.match(/(\d+(?:[.,]\d{1,2})?)/);
  const amount = m ? Number(m[1].replace(",", ".")) : null;
  let category: string | null = null;
  const c = text.match(/(?:^|\s)(?:на|за)\s+([A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё\- ]*?)\s*$/i);
  if (c) category = c[1].trim();
  return { kind: income ? "income" : "expense", amount, category };
}

export type ToolServer = Pick<McpServer, "registerTool">;
type Client = Pick<typeof core, "get" | "post" | "put" | "patch" | "del">;
/** Контекст регистрации: клиент ядра запроса + включить ли annotations (gateway). */
export interface ToolCtx {
  client: Client;
  withMeta?: boolean;
  /** Vestora Goals: какие приложения включать в обзор целей (по скоупам подключения; задаёт шлюз). */
  goalSources?: GoalSources;
}

/** Группы scope каталога Vestora для инструментов Опоры (§1.5 дизайна). Пустой массив — без scope. */
const READ = ["opora:read"];
const WRITE = ["opora:write"];
const DELETE = ["opora:delete"];
const READ_TOOLS = [
  "opora_plan", "opora_list", "opora_digest", "opora_doc_expiring", "opora_checklist_list", "opora_day",
  "opora_entry_search", "opora_stats", "opora_money_stats", "opora_practice_stats", "opora_people",
  "opora_get_preferences", "opora_note_list", "opora_note_get", "opora_note_search",
  "opora_shopping_list", "opora_shopping_archive",
  "opora_doc_search", "opora_doc_list", "opora_doc_get", "opora_doc_text", "opora_doc_link", "opora_doc_version_list",
  "opora_doc_links", "opora_doc_linked", "opora_doc_link_targets", "opora_doc_recognition",
  "opora_doc_categories", "opora_doc_template_list",
  "opora_drive_search", "opora_drive_get_metadata", "opora_drive_read",
  "opora_goal_list", "opora_goal_get", "opora_goal_review", "opora_time_list", "opora_task_due_history",
  ...GROWTH_READ_TOOLS,
  ...SCHEDULE_READ_TOOLS,
  ...SECTIONS_READ_TOOLS,
  ...REMINDERS_READ_TOOLS,
];
const DELETE_TOOLS = ["opora_delete", "opora_money_delete", "opora_note_delete", "opora_note_purge", "opora_note_trash_empty", "opora_goal_delete", "opora_practice_delete", ...REMINDERS_DELETE_TOOLS];
/** Необратимые: destructiveHint + step-up в шлюзе. */
export const STEP_UP_LOCAL_TOOLS: ReadonlySet<string> = new Set(["opora_note_purge", "opora_note_trash_empty", "opora_goal_delete"]);
const IRREVERSIBLE = STEP_UP_LOCAL_TOOLS;

export interface ToolMeta {
  scopes: string[];
  readOnly: boolean;
  destructive: boolean;
}

/** Метаданные инструмента по имени: scope, readOnlyHint, destructiveHint. */
export function toolMeta(name: string): ToolMeta {
  if (name === "opora_get_instructions") return { scopes: [], readOnly: true, destructive: false };
  if (READ_TOOLS.includes(name)) return { scopes: READ, readOnly: true, destructive: false };
  if (DELETE_TOOLS.includes(name)) return { scopes: DELETE, readOnly: false, destructive: IRREVERSIBLE.has(name) };
  return { scopes: WRITE, readOnly: false, destructive: false };
}

/** Обёртка registerTool: дописывает annotations; scope хранится в toolMeta() и читается шлюзом. */
function withMeta(server: ToolServer): ToolServer {
  return {
    registerTool: ((name: string, config: Record<string, unknown>, cb: never) => {
      const m = toolMeta(name);
      const annotations = { readOnlyHint: m.readOnly, destructiveHint: m.destructive, ...(config.annotations as object | undefined) };
      return (server.registerTool as (n: string, c: unknown, f: unknown) => unknown)(name, { ...config, annotations }, cb);
    }) as ToolServer["registerTool"],
  };
}

/**
 * Legacy-режим (opora-mcp: свой OAuth/статический Bearer → ядро с api_token, у которого нет step-up):
 * необратимые инструменты НЕ публикуются. Иначе подключённый клиент (ChatGPT/Claude) удалял бы цель
 * или чистил корзину заметок без подтверждения человеком (аудит 05.12.2026). Удаление — в приложении
 * или через шлюз vestora-mcp, где действует step-up.
 */
export function withoutIrreversible(server: ToolServer): ToolServer {
  return {
    registerTool: ((name: string, config: unknown, cb: unknown) => {
      if (STEP_UP_LOCAL_TOOLS.has(name)) return undefined;
      return (server.registerTool as (n: string, c: unknown, f: unknown) => unknown)(name, config, cb);
    }) as ToolServer["registerTool"],
  };
}

/**
 * Набор tools = тонкие обёртки над эндпоинтами opora-core (см. контракт в README).
 * Никакой бизнес-логики здесь: распарсить аргументы, вызвать ядро, вернуть ответ.
 * Контракт эндпоинтов финализируется в Фазе 1 (M3) — при расхождении правим здесь и в ядре синхронно.
 */
export function registerTools(rawServer: ToolServer, ctx: ToolCtx = { client: core }): void {
  // Внутри функции `core` — клиент ЭТОГО запроса (в gateway — с токеном пользователя), а не синглтон.
  const core = ctx.client;
  // Аннотации/scope добавляем только в gateway-режиме (там же step-up на необратимое);
  // legacy отдаёт tools/list как раньше, но без необратимых инструментов (см. withoutIrreversible).
  const server = ctx.withMeta ? withMeta(rawServer) : withoutIrreversible(rawServer);
  registerRulesTools(server, core);

  server.registerTool(
    "opora_ingest",
    {
      title: "Разобрать надиктовку",
      description:
        "Свободный текст → сущности (задача/событие/документ). Пример: «термин в Jobcenter 22 июля 11:00 кабинет 3.11» → событие.",
      inputSchema: { text: z.string().min(1).describe("Свободный текст надиктовки") },
    },
    async ({ text }) => ok(await core.post("/api/ingest", { text })),
  );

  server.registerTool(
    "opora_add",
    {
      title: "Добавить явно",
      description:
        "Явно создать сущность, когда тип уже известен. КАЛЕНДАРЬ vs ДНЕВНИК: всё, что назначено на время/день и должно случиться (термин, приём врача, урок, встреча, серия занятий) → type=event; поездки, факты и заметки о прошедшем дне → opora_entry_add (дневник), НЕ event. Дело без времени → task. " +
        "Ответ: status created | exists (повтор, дубль не создан) | conflict (событие пересекается — не создано, см. conflicts). Много записей сразу → opora_batch. " +
        "По умолчанию запись ЛИЧНАЯ (personal не задан → настройка пользователя); семейное — personal=false только по прямому указанию. Про человека — people (id/имя, см. opora_people). У задачи обязательно category или direction (выбор — в описании category; не уверены — спросите).",
      inputSchema: {
        type: z.enum(["task", "document", "event", "entry"]).describe("Тип сущности"),
        text: z.string().optional().describe("Текст задачи/записи, заголовок события или название документа"),
        direction: z.string().optional().describe("Код направления/сферы (doc/home/lang/money/kids/self или свой из opora_get_preferences→spheres). У задачи нужен direction или category"),
        date: z.string().optional().describe("Дата YYYY-MM-DD: задача to due, документ to expires_on, запись to on_date, событие без времени to день"),
        size: z.enum(["big", "small"]).optional().describe("Размер задачи"),
        starts_at: z.string().optional().describe("Событие: начало «YYYY-MM-DD HH:MM» (Europe/Berlin) или ISO"),
        ends_at: z.string().optional().describe("Событие: конец «YYYY-MM-DD HH:MM» (Europe/Berlin) или ISO"),
        location: z.string().optional().describe("Событие: место"),
        all_day: z.boolean().optional().describe("Событие на весь день (с другими не конфликтует)"),
        at_time: z.string().optional().describe("Задача: время суток ЧЧ:ММ (вместе с date)"),
        ...PLAN_FIELDS,
        status: z.enum(["planned", "in_progress", "done", "cancelled", "rescheduled"]).optional().describe("Статус задачи/события"),
        recurrence: RECURRENCE.optional(),
        exceptions: EXCEPTIONS.optional(),
        allow_conflict: ALLOW_CONFLICT,
        idempotency_key: IDEMPOTENCY_KEY,
      },
    },
    async (a) => {
      let body: Record<string, unknown>;
      const plan = {
        category: a.category,
        urgent: a.urgent,
        important: a.important,
        priority: a.priority,
        status: a.status,
        personal: a.personal,
        people: a.people,
        idempotency_key: a.idempotency_key,
      };
      switch (a.type) {
        case "event": {
          body = {
            type: "event",
            title: a.text,
            starts_at: a.starts_at ?? a.date,
            ends_at: a.ends_at,
            location: a.location,
            direction: a.direction,
            all_day: a.all_day ?? (!a.starts_at && !!a.date),
            recurrence: a.recurrence,
            exceptions: a.exceptions,
            allow_conflict: a.allow_conflict,
            ...plan,
          };
          break;
        }
        case "document":
          body = { type: "document", title: a.text, direction: a.direction, expires_on: a.date };
          break;
        case "entry":
          body = { type: "entry", text: a.text, on_date: a.date };
          break;
        default:
          body = { type: "task", text: a.text, direction: a.direction, size: a.size, due: a.date, at_time: a.at_time, ...plan };
      }
      return ok(await core.post("/api/items", body));
    },
  );

  server.registerTool(
    "opora_batch",
    {
      title: "Пакет операций",
      description:
        "До 200 операций за ОДИН вызов (план на неделю/семестр, импорт расписания) — вместо десятков opora_add. Каждая операция в своей транзакционной точке: ошибка/конфликт одной не трогает остальные; ответ results[] — статус по каждой (created/exists/updated/deleted/already_deleted/cancelled/restored/conflict/not_found/error) + summary. " +
        "Повтор того же пакета дублей не создаёт (batch_key или idempotency_key у операции, иначе естественный ключ). " +
        "Личное по умолчанию; people — назначенный человек (при неоднозначном имени эта операция вернёт error со списком вариантов, остальные выполнятся). op: add {kind, ...поля как в opora_add (title/text, starts_at, ends_at, recurrence, exceptions, category, …)} | update {kind, id, ...поля} | delete {kind, id} | cancel_occurrence / modify_occurrence / restore_occurrence {id серии, date, ...поля для modify}.",
      inputSchema: {
        ops: z
          .array(
            z
              .object({
                op: z.enum(["add", "update", "delete", "cancel_occurrence", "modify_occurrence", "restore_occurrence"]),
                kind: z.enum(["task", "event"]).optional().describe("Для *_occurrence не нужен"),
                id: z.string().optional(),
                date: z.string().optional().describe("Для *_occurrence: местная дата вхождения YYYY-MM-DD"),
                title: z.string().optional().describe("Заголовок события"),
                text: z.string().optional().describe("Текст задачи (или заголовок события)"),
                direction: z.string().optional(),
                size: z.enum(["big", "small"]).optional(),
                due: z.string().optional().describe("Срок задачи YYYY-MM-DD"),
                at_time: z.string().optional(),
                starts_at: z.string().optional(),
                ends_at: z.string().optional(),
                location: z.string().optional(),
                all_day: z.boolean().optional(),
                ...PLAN_FIELDS,
                status: z.enum(["planned", "in_progress", "done", "cancelled", "rescheduled"]).optional(),
                recurrence: RECURRENCE.optional(),
                exceptions: EXCEPTIONS.optional(),
                restore_dates: z.array(z.string()).optional(),
                allow_conflict: z.boolean().optional(),
                idempotency_key: z.string().max(200).optional(),
              })
              .passthrough(),
          )
          .min(1)
          .max(200),
        batch_key: z
          .string()
          .max(150)
          .optional()
          .describe("Ключ пакета: add без своего idempotency_key получает ключ «batch_key:номер». Повторите тот же пакет с тем же ключом после сбоя — дублей не будет"),
      },
    },
    async (args) => ok(await core.post("/api/batch", args)),
  );

  server.registerTool(
    "opora_occurrence",
    {
      title: "Вхождение серии",
      description:
        "Одно вхождение повторяющегося события. cancel — отменить (повторная отправка серии его НЕ восстановит), modify — перенести/изменить только эту дату (starts_at/ends_at/title/location…), restore — вернуть отменённое. Правка всей серии — opora_update(kind=event, id серии).",
      inputSchema: {
        id: z.string().describe("id серии (события с recurrence)"),
        date: z.string().describe("Местная дата вхождения YYYY-MM-DD"),
        action: z.enum(["cancel", "modify", "restore"]),
        title: z.string().optional(),
        starts_at: z.string().optional().describe("Новое начало «YYYY-MM-DD HH:MM» (Europe/Berlin)"),
        ends_at: z.string().optional(),
        location: z.string().optional(),
        priority: z.enum(["critical", "high", "normal", "low"]).optional(),
        status: z.enum(["planned", "in_progress", "done", "cancelled", "rescheduled"]).optional(),
        allow_conflict: ALLOW_CONFLICT,
      },
    },
    async ({ id, ...rest }) => ok(await core.post(`/api/events/${encodeURIComponent(id)}/occurrence`, rest)),
  );

  server.registerTool(
    "opora_plan",
    {
      title: "План на период",
      description:
        "Всё запланированное на диапазон дат (до 400 дней): события с РАСКРЫТЫМИ вхождениями серий (отменённые даты исключены, изменённые — на новом времени), задачи со сроком, записи дневника (поездки, факты). Время — Europe/Berlin. Для планирования и поиска свободного времени; один день — from=to (для сегодняшнего дня в ответе также development — «Моё развитие»).",
      inputSchema: {
        from: z.string().describe("Начало YYYY-MM-DD"),
        to: z.string().optional().describe("Конец YYYY-MM-DD включительно (по умолчанию = from)"),
      },
    },
    async (args) => {
      const plan = await core.get(`/api/plan${query(args)}`);
      // Один день (from=to) → вместе с блоком «Моё развитие» (практики, спринт, сроки, контрольная точка).
      return ok(args.from && (!args.to || args.to === args.from) ? await withDevelopment(plan, core, args.from) : plan);
    },
  );

  server.registerTool(
    "opora_list",
    {
      title: "Что открыто",
      description:
        "Открытые задачи и ближайшие события (с category/urgent/important/priority/plan_status, personal и people — назначенные люди), опционально по направлению. Серии здесь — одной строкой; вхождения по датам — opora_plan.",
      inputSchema: {
        direction: z.string().optional().describe("Код направления"),
        status: z.enum(["open", "done"]).optional().describe("По умолчанию open"),
      },
    },
    async (args) => ok(await core.get(`/api/list${query(args)}`)),
  );

  server.registerTool(
    "opora_close",
    {
      title: "Закрыть задачу",
      description: "Отметить задачу выполненной по её id.",
      inputSchema: { id: z.string().describe("id задачи") },
    },
    async ({ id }) => ok(await core.post(`/api/tasks/${encodeURIComponent(id)}/close`)),
  );

  server.registerTool(
    "opora_digest",
    {
      title: "Что горит сегодня",
      description: "Сводка: задачи с датой, события и истекающие документы в горизонте.",
      inputSchema: {},
    },
    async () => ok(await core.get("/api/digest")),
  );

  server.registerTool(
    "opora_doc_add",
    {
      title: "Добавить документ",
      description: "Документ (только метаданные): название, орган, номер, срок действия.",
      inputSchema: {
        title: z.string().describe("Название документа"),
        kind: z.string().optional(),
        number: z.string().optional().describe("Номер документа/дела"),
        authority: z.string().optional().describe("Орган"),
        expires_on: z.string().optional().describe("Срок действия YYYY-MM-DD"),
        note: z.string().optional(),
      },
    },
    async (args) => ok(await core.post("/api/documents", args)),
  );

  server.registerTool(
    "opora_doc_expiring",
    {
      title: "Что истекает",
      description: "Документы с истекающим сроком действия.",
      inputSchema: {
        within: z.number().int().positive().optional().describe("В пределах N дней (по умолчанию 30)"),
      },
    },
    async ({ within }) => ok(await core.get(`/api/documents/expiring${query({ within })}`)),
  );

  // ── чек-листы (M4, шаг 2): проектные списки со стойкой отметкой «сделано» ──
  server.registerTool(
    "opora_checklist_add",
    {
      title: "Создать чек-лист",
      description:
        "Проектный список пунктов (отметка «сделано» держится, не сбрасывается как практика дня). Можно привязать к задаче через task_id — тогда у задачи виден прогресс N/M.",
      inputSchema: {
        title: z.string().min(1).describe("Название чек-листа"),
        direction: z.string().optional().describe("Код направления (doc/home/lang/money/kids/self)"),
        task_id: z.string().optional().describe("id задачи, к которой привязать чек-лист"),
      },
    },
    async (args) => ok(await core.post("/api/checklists", args)),
  );

  server.registerTool(
    "opora_checklist_item_add",
    {
      title: "Добавить пункт",
      description: "Добавить пункт в конец чек-листа.",
      inputSchema: {
        checklist_id: z.string().describe("id чек-листа"),
        text: z.string().min(1).describe("Текст пункта"),
      },
    },
    async (args) => ok(await core.post("/api/checklists/item", args)),
  );

  server.registerTool(
    "opora_checklist_item_toggle",
    {
      title: "Отметить пункт",
      description: "Отметить/снять пункт чек-листа. Без done — переключает текущее состояние.",
      inputSchema: {
        item_id: z.string().describe("id пункта"),
        done: z.boolean().optional().describe("true — сделано, false — снять; без поля — переключить"),
      },
    },
    async (args) => ok(await core.post("/api/checklists/item/toggle", args)),
  );

  server.registerTool(
    "opora_checklist_list",
    {
      title: "Чек-листы",
      description: "Все чек-листы с пунктами (по порядку) и прогрессом «сделано/всего».",
      inputSchema: {},
    },
    async () => ok(await core.get("/api/checklists")),
  );

  // ── обновление / мягкое удаление (шаг 3) ──────────────────────────────────
  const PLURAL: Record<string, string> = {
    task: "tasks",
    event: "events",
    document: "documents",
    checklist: "checklists",
  };

  server.registerTool(
    "opora_update",
    {
      title: "Изменить",
      description:
        "Частично обновить задачу/событие/документ — только переданные поля. Для события text — это заголовок; для документа text — название. " +
        "Событие-серия: правится ВСЯ серия (время, recurrence; exceptions ДОБАВЛЯЮТ отменённые даты, restore_dates возвращают); одно вхождение — opora_occurrence. " +
        "Сдвиг события на занятое время → status conflict без изменений (allow_conflict: true — сохранить). personal — перенос в личное/семейное. people — сменить назначенных ([] — снять).",
      inputSchema: {
        kind: z.enum(["task", "event", "document"]).describe("Тип сущности"),
        id: z.string().describe("id сущности"),
        text: z.string().optional().describe("Текст задачи / заголовок события / название документа"),
        direction: z.string().optional().describe("Код направления"),
        size: z.enum(["big", "small"]).optional().describe("Размер задачи"),
        due: z.string().optional().describe("Срок задачи YYYY-MM-DD (пусто — снять)"),
        at_time: z.string().optional().describe("Время задачи ЧЧ:ММ (пусто — снять)"),
        starts_at: z.string().optional().describe("Начало события «YYYY-MM-DD HH:MM» (Europe/Berlin)"),
        ends_at: z.string().optional().describe("Конец события «YYYY-MM-DD HH:MM» (пусто — снять)"),
        location: z.string().optional().describe("Место события"),
        all_day: z.boolean().optional().describe("Событие на весь день"),
        ...PLAN_FIELDS,
        status: z
          .string()
          .optional()
          .describe("Задача/событие: planned|in_progress|done|cancelled|rescheduled. Документ: valid|in_progress|expired|replaced"),
        recurrence: RECURRENCE.nullable().optional().describe("Событие: новое правило серии; null — сделать разовым"),
        exceptions: EXCEPTIONS.optional(),
        restore_dates: z.array(z.string()).optional().describe("Событие-серия: вернуть отменённые даты YYYY-MM-DD"),
        allow_conflict: ALLOW_CONFLICT,
        note: z.string().optional().describe("Заметка документа"),
        expires_on: z.string().optional().describe("Срок действия документа YYYY-MM-DD"),
      },
    },
    async ({ kind, id, ...fields }) =>
      ok(await core.patch(`/api/${PLURAL[kind]}/${encodeURIComponent(id)}`, fields)),
  );

  server.registerTool(
    "opora_delete",
    {
      title: "Удалить (мягко)",
      description:
        "Мягко удалить задачу/событие/документ/чек-лист (deleted_at). Не стирается физически — можно восстановить. Событие-серия удаляется целиком; одно вхождение — opora_occurrence(action=cancel). Повтор удаления задачи/события — already_deleted, не ошибка.",
      inputSchema: {
        kind: z.enum(["task", "event", "document", "checklist"]).describe("Тип сущности"),
        id: z.string().describe("id сущности"),
      },
    },
    async ({ kind, id }) => ok(await core.del(`/api/${PLURAL[kind]}/${encodeURIComponent(id)}`)),
  );

  // ── люди ──────────────────────────────────────────────────────────────────
  //
  // ЧЕТЫРЕ ИНСТРУМЕНТА СНЯТЫ 24.08.2026: `opora_person_add`, `opora_person_list`,
  // `opora_person_tag`, `opora_by_person`. Все четверо ходили в `/api/people/*`, а те — в
  // легаси-таблицы `people` / `item_people`, снесённые миграцией 0074. Живая ось людей лежит в
  // `categories kind='person'` и с этими маршрутами не пересекалась ни одной строкой: связи,
  // заведённые через `opora_person_tag`, не появлялись ни в фильтре, ни на карточках.
  //
  // Инструмент, который принимает вызов и молча пишет в никуда, хуже отсутствующего: он
  // отвечает «ок». Поэтому сняты целиком, а не заглушены.
  //
  // ЗАМЕНЫ ПОКА НЕТ, и это осознанно. Ось людей в кабинете правится в форме записи, а через MCP
  // за неё отвечает разбор надиктовки (`opora_ingest`). Отдельный инструмент тэгирования по
  // живой оси заведём, когда он понадобится, — а не затем, чтобы сохранить прежнее имя.

  // ── дневник (шаг 4): заметки КАК ЕСТЬ, без разбора на сущности ─────────────
  server.registerTool(
    "opora_entry_add",
    {
      title: "Записать в дневник",
      description:
        "Добавить заметку в дневник КАК ЕСТЬ, текстом, без парсинга на задачи/события (это НЕ ingest). ДНЕВНИК — для фактов дня: поездки, что произошло, наблюдения. Назначенное на время (термин, урок, приём) — НЕ сюда, а opora_add type=event. В один день можно много записей. on_date по умолчанию — сегодня.",
      inputSchema: {
        text: z.string().min(1).describe("Текст заметки"),
        on_date: z.string().optional().describe("Дата записи YYYY-MM-DD (по умолчанию сегодня)"),
      },
    },
    async (args) => ok(await core.post("/api/entries", args)),
  );

  server.registerTool(
    "opora_day",
    {
      title: "День",
      description:
        "Собранный слой дня (оглядка назад): что произошло (закрытые задачи, события, добавленные документы) + мои записи за эту дату. Для сегодняшнего дня в ответе есть блок development («Моё развитие»: практики с done, задачи со сроком сегодня и просроченные, активный спринт — день N из M, ближайшая контрольная точка). Для ПЛАНИРОВАНИЯ (что назначено, вхождения серий, свободное время, диапазон дат) — opora_plan.",
      inputSchema: {
        date: z.string().optional().describe("Дата YYYY-MM-DD (по умолчанию сегодня)"),
      },
    },
    async ({ date }) => ok(await withDevelopment(await core.get(`/api/entries${query({ date })}`), core, date)),
  );

  server.registerTool(
    "opora_entry_search",
    {
      title: "Поиск по записям",
      description: "Найти записи дневника по слову или фразе (поездки, факты дня). Календарь по датам — opora_plan.",
      inputSchema: { query: z.string().min(1).describe("Что искать") },
    },
    async ({ query: q }) => ok(await core.get(`/api/entries${query({ q })}`)),
  );

  server.registerTool(
    "opora_practice_add",
    {
      title: "Добавить практику",
      description: "Создать ежедневную практику (повторяющееся действие).",
      inputSchema: {
        text: z.string().describe("Текст практики"),
        direction: z.string().optional().describe("Код направления (doc/home/lang/money/kids/self)"),
      },
    },
    async (a) => ok(await core.post("/api/practices", { text: a.text, direction: a.direction })),
  );

  server.registerTool(
    "opora_practice_delete",
    {
      title: "Удалить привычку (мягко)",
      description:
        "Мягко удалить привычку (практику): исчезает из «Сегодня», спринта, списков и статистики, связи с целями и спринтом снимаются; история отметок остаётся. restore=true — вернуть удалённую (связи не восстанавливаются). Повторное удаление — already_deleted, не ошибка. id — из opora_practice_stats.",
      inputSchema: {
        id: z.string().describe("id привычки (practice_id)"),
        restore: z.boolean().optional().describe("true — восстановить ранее удалённую привычку"),
      },
    },
    async ({ id, restore }) =>
      ok(restore ? await core.post(`/api/practices/${encodeURIComponent(id)}/restore`) : await core.del(`/api/practices/${encodeURIComponent(id)}`)),
  );

  server.registerTool(
    "opora_stats",
    {
      title: "Статистика",
      description: "Сводка: задачи по неделям, стрики практик, нагрузка по направлениям, плотность терминов.",
      inputSchema: {},
    },
    async () => ok(await core.get("/api/stats")),
  );

  // ── деньги (ЭТАП 1): доход/расход надиктовкой → /api/money (opora-core) ──
  server.registerTool(
    "opora_money_add",
    {
      title: "Записать деньги",
      description:
        "Доход или расход надиктовкой. «потратил 40 евро на продукты» → расход 40 €, категория «продукты». «получил 1500 зарплата» → доход. Сумма в евро; категория по названию (создаётся, если новая). По умолчанию тип — расход. Контур scope: personal (по умолчанию, семейный бюджет) или business (бизнес — считается ОТДЕЛЬНО, в семейный бюджет и лимиты не попадает). Для business: client (клиент), project (проект/заказ), payment_status (paid — оплачен, по умолчанию; invoiced — счёт выставлен, ждём оплату); категории у бизнес-записи нет.",
      inputSchema: {
        text: z.string().min(1).describe("Фраза: «потратил 40 евро на продукты», «получил 1500 зарплата»"),
        kind: z.enum(["income", "expense"]).optional().describe("Явно доход/расход (иначе определяется по тексту)"),
        amount: z.number().optional().describe("Сумма в евро (иначе берётся из текста)"),
        category: z.string().optional().describe("Категория явно (иначе из текста)"),
        on_date: z.string().optional().describe("Дата операции YYYY-MM-DD (по умолчанию сегодня)"),
        note: z.string().optional().describe("Заметка (по умолчанию — исходная фраза)"),
        scope: z.enum(["personal", "business"]).optional().describe("Контур: personal — семейный бюджет (по умолчанию), business — бизнес (отдельно от семьи)"),
        client: z.string().max(200).optional().describe("Только business: клиент (необязательно)"),
        project: z.string().max(200).optional().describe("Только business: проект/заказ (необязательно)"),
        payment_status: z.enum(["invoiced", "paid"]).optional().describe("Только business: invoiced — счёт выставлен, paid — оплачен (по умолчанию paid)"),
      },
    },
    async (args) => {
      const p = parseMoneyText(args.text);
      const business = args.scope === "business";
      const body = {
        kind: args.kind ?? p.kind,
        amount: args.amount ?? p.amount ?? undefined,
        // категории — справочник семейного бюджета; бизнес-запись их не получает
        category: business ? undefined : args.category ?? p.category ?? undefined,
        on_date: args.on_date,
        note: args.note ?? args.text,
        ...(business
          ? { scope: "business", client: args.client, project: args.project, payment_status: args.payment_status }
          : {}),
      };
      return ok(await core.post("/api/money", body));
    },
  );

  // ── аналитика денег: сводка + категории + динамика за период (для голосовых вопросов) ──
  server.registerTool(
    "opora_money_stats",
    {
      title: "Аналитика денег",
      description:
        "Сводка + расходы по категориям (доля %) + динамика по месяцам за период. Чтобы ответить «сколько потратил на еду в этом месяце». mode: month|year (по умолчанию месяц), period: YYYY-MM или YYYY (по умолчанию текущий). scope: personal (по умолчанию) — семейный бюджет; business — бизнес-сводка месяца: приходы/расходы/итог по ОПЛАЧЕННЫМ записям, разбивка по клиентам (client=null — «без клиента»), неоплаченные счета за любой месяц (open_invoices) и сумма ожидаемых оплат (open_income_cents). Суммы — в центах.",
      inputSchema: {
        mode: z.enum(["month", "year"]).optional().describe("Период: месяц или год (по умолчанию месяц); для business — только месяц"),
        period: z.string().optional().describe("YYYY-MM (месяц) или YYYY (год); по умолчанию текущий"),
        scope: z.enum(["personal", "business"]).optional().describe("Контур: personal — семья (по умолчанию), business — бизнес"),
      },
    },
    async (args) => ok(await core.get(`/api/money/stats${query(args)}`)),
  );

  // ── удаление операции (доводка): закрыть дыру «финансы нельзя удалить штатно» ──
  server.registerTool(
    "opora_money_delete",
    {
      title: "Удалить операцию",
      description: "Мягко удалить операцию дохода/расхода по её id (deleted_at, физически не стирается). Для чистки ошибочных или тестовых трат — штатно, без прямого доступа к БД.",
      inputSchema: {
        id: z.string().describe("id операции (transactions.id)"),
      },
    },
    async ({ id }) => ok(await core.del(`/api/money/${encodeURIComponent(id)}`)),
  );

  // ── практики (ЭТАП 3): отметить голосом + аналитика (heatmap/стрики) ──
  server.registerTool(
    "opora_practice_mark",
    {
      title: "Отметить практику",
      description:
        "Отметить выполнение практики надиктовкой: «сделал зарядку» → отметка на сегодня. Практика ищется по названию; если такой нет — заводится. date — задним числом (YYYY-MM-DD); done:false — снять отметку.",
      inputSchema: {
        practice: z.string().min(1).describe("Название практики, напр. «зарядка», «прогулка»"),
        date: z.string().optional().describe("Дата YYYY-MM-DD (по умолчанию сегодня)"),
        done: z.boolean().optional().describe("false — снять отметку (по умолчанию отметить)"),
      },
    },
    async (args) => ok(await core.post("/api/practices/mark", args)),
  );

  server.registerTool(
    "opora_practice_stats",
    {
      title: "Стрики практик",
      description:
        "По каждой практике: текущий и максимальный стрик, отметок за месяц, даты отметок за год (heatmap). Чтобы ответить «какой у меня стрик по прогулке».",
      inputSchema: {},
    },
    async () => ok(await core.get("/api/practices/stats")),
  );

  // ── лимит категории (Хотелка 2): месячный лимит трат надиктовкой ──
  server.registerTool(
    "opora_budget_limit_set",
    {
      title: "Лимит категории",
      description:
        "Задать месячный лимит трат на категорию: «лимит на еду 400 в месяц» → category:«еда», amount:400 (в ЕВРО). Категория по названию (создаётся, если новой). amount:0 — снять лимит. Трату не блокирует, только индикация в Аналитике.",
      inputSchema: {
        category: z.string().min(1).describe("Название категории, напр. «еда», «продукты»"),
        amount: z.number().describe("Лимит в ЕВРО в месяц (0 — снять лимит)"),
      },
    },
    async (args) => ok(await core.post("/api/budget/limit", args)),
  );

  registerShoppingTools(server, core); // «Покупки» — src/shoppingTools.ts
  registerSectionsTools(server, core); // «Уведомления», «Фото и чеки», «Настройки» (prompt-9003) — src/sectionsTools.ts
  registerRemindersTools(server, core); // отдельные напоминания на время (задача 9004) — src/remindersTools.ts
  registerNotesTools(server, core); // «Заметки» (prompt-9901) — src/notesTools.ts
  registerDocsTools(server, core); // «Документы v2» (prompt-9770) — src/docsTools.ts
  registerGoalsTools(server, core, ctx.goalSources); // Vestora Goals — src/goalsTools.ts
  registerGrowthTools(server, core); // «Моё развитие» — src/growthTools.ts
  registerScheduleTools(server, core); // расписание Алисы и график Флеге — src/scheduleTools.ts
}
