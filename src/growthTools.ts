import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Инструменты «Моё развитие»: годовой план, 90-дневные циклы (марафоны), спринты, направления, недельный обзор.
 * Тонкие обёртки над /api/growth/** opora-core: RLS, проверки ввода, снимки истории и флаг GOALS_ENABLED — в ядре.
 * Задачи и привычки здесь не создаются — только ссылки на существующие (opora_list / opora_add — отдельно).
 */
type Client = Pick<typeof core, "get" | "post" | "patch" | "del">;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const UUID = z.string().uuid();
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "дата YYYY-MM-DD");
const GOAL_AREA = z.enum(["business", "finance", "health", "learning", "family", "growth"]);
const COLOR = z.enum(["home", "money", "kids", "lang", "docs", "chores", "self", "sky", "violet", "teal", "plum", "rose", "sand", "indigo"]);
const OUTCOME = z.enum(["achieved", "partial", "carried", "dropped"]);
const LANG = z.enum(["ru", "de", "en"]).optional().describe("Язык названий по умолчанию (ru)");

export const GROWTH_READ_TOOLS = ["opora_growth_overview", "opora_growth_plan", "opora_growth_cycle_get", "opora_growth_sprint_get", "opora_growth_week"] as const;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec) : []);

/**
 * Блок «Моё развитие» для «что на сегодня»: сжатая выжимка того же ответа /api/growth, что отдаёт opora_growth_overview
 * (отдельных запросов к данным нет). Ядро считает «сегодня» по Берлину, поэтому блок относится к сегодняшней дате.
 */
export function buildDevelopment(overview: unknown): Rec {
  const o = rec(overview);
  const today = rec(o.today);
  const date = typeof today.date === "string" ? today.date : null;
  const sprint = o.sprint ? rec(o.sprint) : null;
  const cp = arr(rec(o.cycle).checkpoints);
  const next = cp.find((c) => c.overdue !== true) ?? cp[0] ?? null;
  const todayTasks = arr(today.tasks);
  const overdue = new Map<string, Rec>();
  for (const t of todayTasks) if (t.overdue === true) overdue.set(String(t.task_id), t);
  for (const t of arr(rec(o.overdue).items)) if (!overdue.has(String(t.task_id))) overdue.set(String(t.task_id), t);
  return {
    date,
    practices: arr(today.practices),
    tasks_due_today: todayTasks.filter((t) => t.overdue !== true && t.due === date),
    tasks_overdue: [...overdue.values()],
    sprint: sprint ? { id: sprint.id, title: sprint.title, phase: sprint.phase, day: sprint.day, total: sprint.total, starts_on: sprint.starts_on, ends_on: sprint.ends_on } : null,
    next_checkpoint: next,
  };
}

/**
 * Дополнить ответ дня блоком development. Только когда запрошен сегодняшний день (date не задан или совпал с датой ядра);
 * сбой «Моего развития» не ломает основной ответ — development: null.
 */
export async function withDevelopment(data: unknown, client: Pick<typeof core, "get">, date?: string): Promise<unknown> {
  let development: Rec | null = null;
  try {
    const dev = buildDevelopment(await client.get("/api/growth"));
    if (!date || dev.date === date) development = dev;
  } catch {
    development = null;
  }
  return data && typeof data === "object" && !Array.isArray(data) ? { ...(data as Rec), development } : { day: data, development };
}

export function registerGrowthTools(server: Pick<McpServer, "registerTool">, client: Client = core): void {
  server.registerTool(
    "opora_growth_overview",
    {
      title: "Моё развитие: обзор",
      description:
        "Главный экран «Моё развитие» одним вызовом: year (цель года — vision, день N из 365), cycle (текущий 90-дневный марафон: цели с прогрессом, контрольные точки), " +
        "sprint (текущий спринт: задачи, привычки, facts — факт выполнения), today (задачи и привычки на сегодня, события календаря), areas (направления: цели, этапы, " +
        "measurable_pct — только при данных, practices_7d), overdue, week (факты недели + сохранённый обзор). setup не null — год ещё не начат, там подсказка дат. " +
        "Начинайте с этого инструмента, когда пользователь спрашивает о прогрессе, плане или что делать. null у процента = нет данных, а не 0.",
      inputSchema: { lang: LANG },
    },
    async ({ lang }) => ok(await client.get(`/api/growth${query({ lang })}`)),
  );

  server.registerTool(
    "opora_growth_plan",
    {
      title: "План и история",
      description: "Все годы, циклы (с целями и итогами outcome) и спринты, включая закрытые — для обзора истории и планирования следующего этапа.",
      inputSchema: {},
    },
    async () => ok(await client.get("/api/growth/plan")),
  );

  server.registerTool(
    "opora_growth_cycle_get",
    {
      title: "Цикл (марафон) подробно",
      description: "Один цикл: даты, день N из M, намерение, цели с focus (результат на цикл) и прогрессом, контрольные точки (этапы целей со сроком в цикле), спринты; у закрытого — snapshot с фактами на момент закрытия.",
      inputSchema: { id: UUID.describe("id цикла — из opora_growth_overview или opora_growth_plan") },
    },
    async ({ id }) => ok(await client.get(`/api/growth/cycles/${enc(id)}`)),
  );

  server.registerTool(
    "opora_growth_sprint_get",
    {
      title: "Спринт подробно",
      description: "Спринт: ожидаемый результат (expected), задачи и привычки (ссылки на существующие в Опоре), facts — фактическое выполнение (задачи N из M, отметки привычек из возможных), анализ (review).",
      inputSchema: { id: UUID },
    },
    async ({ id }) => ok(await client.get(`/api/growth/sprints/${enc(id)}`)),
  );

  server.registerTool(
    "opora_growth_week",
    {
      title: "Неделя: факты и обзор",
      description:
        "Факты недели (пн–вс): закрытые задачи (всего и связанные с целями/спринтами), отметки привычек, время, внесённые показатели, переносы сроков; плюс сохранённый обзор. " +
        "Для недельного обзора: сначала прочитайте этот инструмент и opora_growth_overview, затем предложите пользователю текст «Что получилось / Что мешало / Фокус» — разделяя факты и рекомендации.",
      inputSchema: { week_start: DATE.optional().describe("Любая дата недели; по умолчанию текущая неделя") },
    },
    async ({ week_start }) => ok(await client.get(`/api/growth/week${query({ week_start })}`)),
  );

  server.registerTool(
    "opora_growth_week_save",
    {
      title: "Сохранить недельный обзор",
      description:
        "Сохранить обзор недели: wins (что получилось), lessons (что мешало, выводы), next_focus (фокус следующей недели). Повтор на ту же неделю правит запись. " +
        "Сохраняйте только текст, который пользователь написал или одобрил.",
      inputSchema: {
        week_start: DATE.optional(),
        wins: z.string().max(4000).optional(),
        lessons: z.string().max(4000).optional(),
        next_focus: z.string().max(4000).optional(),
      },
    },
    async (b) => ok(await client.post("/api/growth/week", b)),
  );

  server.registerTool(
    "opora_growth_year_save",
    {
      title: "Годовой план",
      description:
        "Без id — начать год: starts_on (по умолчанию сегодня), first_cycle_ends_on (чтобы сохранить даты уже идущего марафона), first_cycle_title, vision. " +
        "Создаёт 4 цикла по ~90 дней + дни годового анализа; активные цели, пересекающиеся с первым циклом, подключаются сами. Не создавайте год, если он уже есть (opora_growth_overview → year). " +
        "С id — правка: title, vision (к чему стремлюсь в этом году), review (итог года).",
      inputSchema: {
        id: UUID.optional(),
        starts_on: DATE.optional(),
        first_cycle_ends_on: DATE.optional(),
        first_cycle_title: z.string().max(120).optional(),
        title: z.string().max(120).optional(),
        vision: z.string().max(4000).optional(),
        review: z.string().max(8000).optional(),
        lang: LANG,
      },
    },
    async ({ id, ...b }) => ok(id ? await client.patch(`/api/growth/year/${enc(id)}`, b) : await client.post("/api/growth/year", b)),
  );

  server.registerTool(
    "opora_growth_cycle_save",
    {
      title: "Цикл: правка и цели",
      description:
        "Правка цикла (title, intention — главное на 90 дней, review, starts_on/ends_on — без пересечений с другими циклами). " +
        "goal_action: add — подключить существующую цель (goal_id из opora_goal_list; создать цель — opora_goal_save), update — изменить focus (ожидаемый результат по цели в этом цикле), " +
        "remove — отключить цель от цикла (сама цель остаётся). Контрольные точки — это этапы целей (opora_goal_link type=task) со сроком внутри цикла.",
      inputSchema: {
        id: UUID.describe("id цикла"),
        title: z.string().max(120).optional(),
        intention: z.string().max(4000).optional(),
        review: z.string().max(8000).optional(),
        starts_on: DATE.optional(),
        ends_on: DATE.optional(),
        goal_action: z.enum(["add", "update", "remove"]).optional(),
        goal_id: UUID.optional(),
        focus: z.string().max(1000).optional(),
      },
    },
    async ({ id, goal_action, goal_id, focus, ...fields }) => {
      const out: Record<string, unknown> = {};
      if (Object.values(fields).some((v) => v !== undefined)) out.cycle = await client.patch(`/api/growth/cycles/${enc(id)}`, fields);
      if (goal_action) {
        if (!goal_id) throw new Error("goal_id: обязателен для goal_action");
        out.goal = await client.post(`/api/growth/cycles/${enc(id)}/goals`, { action: goal_action, goal_id, focus });
      }
      if (!Object.keys(out).length) throw new Error("нечего менять: передайте поля цикла или goal_action");
      return ok(out);
    },
  );

  server.registerTool(
    "opora_growth_cycle_close",
    {
      title: "Закрыть цикл",
      description:
        "Подвести итог 90-дневного цикла: outcomes — итог по каждой цели {goal_id: achieved|partial|carried|dropped} (не указан: выполненная цель = achieved, иначе carried), review — анализ словами пользователя. " +
        "carried — цель продолжится в следующем цикле, история закрытого цикла сохраняется со снимком фактов. Закрытие не отменяется: вызывайте только по явной просьбе пользователя, предварительно показав итоги.",
      inputSchema: {
        id: UUID,
        outcomes: z.record(UUID, OUTCOME).optional(),
        review: z.string().max(8000).optional(),
      },
    },
    async ({ id, ...b }) => ok(await client.post(`/api/growth/cycles/${enc(id)}/close`, b)),
  );

  server.registerTool(
    "opora_growth_sprint_save",
    {
      title: "Спринт: создать или изменить",
      description:
        "Без id — новый спринт: days (10, 20 или любое 1–90; по умолчанию 10) или ends_on; starts_on по умолчанию — день после прошлого спринта или сегодня; cycle_id — по дате; " +
        "expected — ожидаемый результат; task_ids / practice_ids — СУЩЕСТВУЮЩИЕ задачи и привычки (id из opora_list / opora_plan), не создавайте дубли задач. " +
        "С id — правка title, expected, review (анализ), starts_on/ends_on.",
      inputSchema: {
        id: UUID.optional(),
        cycle_id: UUID.optional(),
        title: z.string().max(120).optional(),
        starts_on: DATE.optional(),
        days: z.number().int().min(1).max(90).optional(),
        ends_on: DATE.optional(),
        expected: z.string().max(4000).optional(),
        review: z.string().max(8000).optional(),
        task_ids: z.array(UUID).max(100).optional(),
        practice_ids: z.array(UUID).max(100).optional(),
        lang: LANG,
      },
    },
    async ({ id, task_ids, practice_ids, cycle_id, days, lang, ...b }) => {
      if (!id) return ok(await client.post("/api/growth/sprints", { ...b, cycle_id, days, lang, task_ids, practice_ids }));
      const out: Record<string, unknown> = { sprint: await client.patch(`/api/growth/sprints/${enc(id)}`, b) };
      if (task_ids?.length || practice_ids?.length) out.items = await client.post(`/api/growth/sprints/${enc(id)}/items`, { action: "add", task_ids, practice_ids });
      return ok(out);
    },
  );

  server.registerTool(
    "opora_growth_sprint_items",
    {
      title: "Задачи и привычки спринта",
      description: "action=add — взять в спринт существующие задачи/привычки (task_ids, practice_ids); action=remove — убрать из спринта (сами задачи не удаляются). Закрытый спринт не меняется.",
      inputSchema: {
        id: UUID.describe("id спринта"),
        action: z.enum(["add", "remove"]),
        task_ids: z.array(UUID).max(100).optional(),
        practice_ids: z.array(UUID).max(100).optional(),
      },
    },
    async ({ id, ...b }) => ok(await client.post(`/api/growth/sprints/${enc(id)}/items`, b)),
  );

  server.registerTool(
    "opora_growth_sprint_close",
    {
      title: "Закрыть спринт",
      description:
        "Закрыть спринт: сохраняется снимок фактов (что планировали и что сделано), review — анализ словами пользователя; carry_open=true — незакрытые задачи и привычки переходят " +
        "в следующий спринт (создаётся той же длины, если его нет). Закрытие не отменяется — только по просьбе пользователя.",
      inputSchema: { id: UUID, review: z.string().max(8000).optional(), carry_open: z.boolean().optional(), lang: LANG },
    },
    async ({ id, ...b }) => ok(await client.post(`/api/growth/sprints/${enc(id)}/close`, b)),
  );

  server.registerTool(
    "opora_growth_area_save",
    {
      title: "Направления развития",
      description:
        "Направления (по умолчанию: Бизнес и финансы, Здоровье и энергия, Семья и отношения, Самодисциплина и привычки, Обучение и навыки). " +
        "Без id — новое (title, color, codes — какие направления целей business/finance/health/learning/family/growth сюда входят). С id — правка или archived=true/false (удаления нет). " +
        "goal_id + area_id — явно отнести цель к направлению (area_id=null — вернуть по коду цели).",
      inputSchema: {
        id: UUID.optional(),
        title: z.string().max(80).optional(),
        color: COLOR.optional(),
        codes: z.array(GOAL_AREA).optional(),
        archived: z.boolean().optional(),
        goal_id: UUID.optional(),
        area_id: UUID.nullable().optional(),
      },
    },
    async ({ id, goal_id, area_id, ...b }) => {
      if (goal_id) return ok(await client.post("/api/growth/goal-area", { goal_id, area_id: area_id ?? null }));
      return ok(id ? await client.patch(`/api/growth/areas/${enc(id)}`, b) : await client.post("/api/growth/areas", b));
    },
  );
}
