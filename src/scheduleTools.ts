import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Расписание Алисы (школа) и график смен «Флеге». Тонкие обёртки над /api/schedule и /api/roster opora-core
 * (тот же маршрут, что и у кабинета; для Bearer — scope opora:read / opora:write, доступ по RLS пространств владельца).
 * Форму данных проверяет ядро (lib/schedule/core.ts, lib/roster/core.ts); здесь — выбор записи, адресация ячеек
 * (день/урок, сотрудник/смена) и слияние правки с текущими данными. Удалений нет.
 */
type Client = Pick<typeof core, "get" | "put">;

export const SCHEDULE_READ_TOOLS = ["opora_schedule_get", "opora_roster_get"] as const;

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const enc = encodeURIComponent;

/* ── общие типы ответов ядра ── */
interface Cell { s: string; n: string; c: string | null }
interface Row { id: string; kind: "lesson" | "break"; label: string; start: string; end: string; cells: Cell[] }
interface SchedData { days: 5 | 6; subjects: { name: string; color: string; teacher: string }[]; rows: Row[] }
interface SchedItem { id: string; title: string; data: SchedData; scope: string; updated_at: string }

const DAY_NAMES = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const DAY_ALIASES: string[][] = [
  ["пн", "пон", "понедельник", "mon", "monday", "montag"], ["вт", "вто", "вторник", "tue", "tuesday", "dienstag"],
  ["ср", "сре", "среда", "wed", "wednesday", "mittwoch"], ["чт", "чет", "четверг", "thu", "thursday", "donnerstag"],
  ["пт", "пят", "пятница", "fri", "friday", "freitag"], ["сб", "суб", "суббота", "sat", "saturday", "samstag"],
];

/** День недели: 1..6, «Пн»…«Сб», английские/немецкие названия → индекс 0..5. */
export function parseDay(v: string | number, days: number): number {
  const s = String(v).trim().toLocaleLowerCase("ru");
  let i = /^[1-6]$/.test(s) ? Number(s) - 1 : DAY_ALIASES.findIndex((a) => a.includes(s));
  if (i < 0 || i >= days) throw new Error(`день «${v}»: нужен 1..${days} или ${DAY_NAMES.slice(0, days).join("/")}`);
  return i;
}

const lessonRows = (d: SchedData) => d.rows.filter((r) => r.kind === "lesson");

/** Один день расписания: уроки (с порядковым номером урока) и паузы в порядке строк. */
export function dayView(d: SchedData, dayIdx: number) {
  let n = 0;
  return d.rows.map((r) => {
    if (r.kind === "break") return { break: true, label: r.label || undefined, start: r.start, end: r.end };
    n += 1;
    const c = r.cells[dayIdx] ?? { s: "", n: "", c: null };
    return { lesson: n, label: r.label || undefined, start: r.start, end: r.end, subject: c.s, note: c.n || undefined };
  });
}

export function scheduleView(it: SchedItem, day?: string | number) {
  const d = it.data;
  const head = { id: it.id, title: it.title, scope: it.scope, updated_at: it.updated_at, days: d.days, subjects: d.subjects };
  if (day !== undefined) {
    const i = parseDay(day, d.days);
    return { ...head, day: DAY_NAMES[i], rows: dayView(d, i) };
  }
  return { ...head, rows: d.rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label || undefined, start: r.start, end: r.end })), by_day: Object.fromEntries(DAY_NAMES.slice(0, d.days).map((nm, i) => [nm, dayView(d, i)])) };
}

async function pickSchedule(client: Client, a: { id?: string; title?: string }, forWrite: boolean): Promise<SchedItem | SchedItem[]> {
  if (a.id) return (await client.get(`/api/schedule${query({ id: a.id })}`)) as SchedItem;
  const items = ((await client.get("/api/schedule")) as { items?: SchedItem[] }).items ?? [];
  if (!items.length) throw new Error("расписаний нет");
  const t = a.title?.trim().toLocaleLowerCase("ru");
  const hit = t ? items.filter((x) => x.title.toLocaleLowerCase("ru").includes(t)) : items;
  if (hit.length === 1) return hit[0];
  if (!hit.length) throw new Error(`расписание «${a.title}» не найдено; есть: ${items.map((x) => `«${x.title}» (${x.id})`).join(", ")}`);
  if (forWrite) throw new Error(`расписаний несколько — укажите id или точнее title: ${hit.map((x) => `«${x.title}» (${x.id})`).join(", ")}`);
  return hit;
}

export interface CellChange { day: string | number; lesson: number; subject?: string; note?: string }

/** Применить правки ячеек к копии данных. Ошибка адресации — до записи. Форму итога проверяет ядро. */
export function applyCellChanges(data: SchedData, changes: CellChange[]) {
  const out: SchedData = JSON.parse(JSON.stringify(data));
  const lessons = lessonRows(out);
  const applied: { day: string; lesson: number; subject: string; note: string; was: string }[] = [];
  const warnings: string[] = [];
  for (const ch of changes) {
    const di = parseDay(ch.day, out.days);
    const row = lessons[ch.lesson - 1];
    if (!row) throw new Error(`урок ${ch.lesson}: в расписании уроков 1..${lessons.length}`);
    while (row.cells.length < 6) row.cells.push({ s: "", n: "", c: null });
    const cell = row.cells[di];
    const was = cell.s;
    if (ch.subject !== undefined) cell.s = ch.subject;
    if (ch.note !== undefined) cell.n = ch.note;
    if (ch.subject && !out.subjects.some((s) => s.name.trim().toLocaleLowerCase() === ch.subject!.trim().toLocaleLowerCase())) {
      warnings.push(`предмета «${ch.subject}» нет в справочнике — ячейка без цвета и учителя`);
    }
    applied.push({ day: DAY_NAMES[di], lesson: ch.lesson, subject: cell.s, note: cell.n, was });
  }
  return { data: out, applied, warnings: [...new Set(warnings)] };
}

/* ── Флеге ── */
interface ShiftType { id: string; label: string; name: string; color: string; start: string; end: string }
interface Staff { id: string; name: string; note: string }
interface RosterState { month: string; config: { staff: Staff[]; types: ShiftType[] }; cells: Record<string, Record<string, string>>; updated_at: string | null }

const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "формат ГГГГ-ММ");
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "формат ГГГГ-ММ-ДД");
const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
const WEEK = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const weekdayOf = (m: string, d: number) => WEEK[(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, d)).getUTCDay() + 6) % 7];

function berlinMonth(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" }).format(now).slice(0, 7);
}

/** Месяц и (необязательно) день из month/date. date главнее month. */
export function resolveMonthDay(a: { month?: string; date?: string }, now = new Date()): { month: string; day?: number } {
  if (a.date) {
    const month = a.date.slice(0, 7);
    const day = Number(a.date.slice(8, 10));
    if (!MONTH.safeParse(month).success || day < 1 || day > daysIn(month)) throw new Error(`date «${a.date}»: нет такого дня`);
    if (a.month && a.month !== month) throw new Error("month и date указывают на разные месяцы");
    return { month, day };
  }
  return { month: a.month ?? berlinMonth(now) };
}

export function rosterDay(st: RosterState, day: number) {
  const { staff, types } = st.config;
  const shifts = types.map((t) => ({
    type: t.id, label: t.label, name: t.name, start: t.start || undefined, end: t.end || undefined,
    staff: staff.filter((s) => st.cells[s.id]?.[String(day)] === t.id).map((s) => s.name),
  }));
  const work = shifts.filter((s) => s.start);
  return { date: `${st.month}-${String(day).padStart(2, "0")}`, weekday: weekdayOf(st.month, day), shifts: shifts.filter((s) => s.staff.length || s.start), work: work.map((s) => ({ shift: s.name || s.label, start: s.start, end: s.end, staff: s.staff })) };
}

export function rosterView(st: RosterState) {
  const { staff, types } = st.config;
  const n = daysIn(st.month);
  const by_day = Array.from({ length: n }, (_, i) => {
    const d = i + 1;
    const row: Record<string, unknown> = { day: d, weekday: weekdayOf(st.month, d) };
    for (const t of types) {
      const names = staff.filter((s) => st.cells[s.id]?.[String(d)] === t.id).map((s) => s.name);
      if (names.length) row[t.label] = names;
    }
    return row;
  });
  const totals = Object.fromEntries(staff.map((s) => [s.name, Object.fromEntries(types.map((t) => [t.label, Object.values(st.cells[s.id] ?? {}).filter((x) => x === t.id).length]).filter(([, c]) => c))]));
  return {
    month: st.month, days_in_month: n, updated_at: st.updated_at,
    staff: staff.map((s) => ({ id: s.id, name: s.name, note: s.note || undefined })),
    types: types.map((t) => ({ id: t.id, label: t.label, name: t.name, start: t.start || undefined, end: t.end || undefined })),
    by_day, totals,
  };
}

function findStaff(staff: Staff[], v: string): Staff {
  const k = v.trim().toLocaleLowerCase("ru");
  const exact = staff.filter((s) => s.id === v || s.name.trim().toLocaleLowerCase("ru") === k);
  const hit = exact.length ? exact : staff.filter((s) => s.name.toLocaleLowerCase("ru").includes(k));
  if (hit.length === 1) return hit[0];
  const list = staff.map((s) => `${s.name} (${s.id})`).join(", ");
  throw new Error(hit.length ? `«${v}» подходит нескольким: ${hit.map((s) => s.name).join(", ")}` : `сотрудник «${v}» не найден; есть: ${list}`);
}

const CLEAR = ["", "off", "-", "выходной", "пусто", "снять"];
/** Тип смены по id, метке или названию; «выходной»/пусто → "" (снять смену). */
export function findShift(types: ShiftType[], v: string): string {
  const k = v.trim().toLocaleLowerCase("ru");
  if (CLEAR.includes(k)) return "";
  const hit = types.find((t) => t.id.toLocaleLowerCase() === k) ?? types.find((t) => t.label.toLocaleLowerCase("ru") === k) ?? types.find((t) => t.name.trim().toLocaleLowerCase("ru") === k);
  if (!hit) throw new Error(`смена «${v}» не найдена; есть: ${types.map((t) => `${t.label} (${t.id}, ${t.name})`).join(", ")}; «выходной» — снять смену`);
  return hit.id;
}

export interface RosterSetArgs { staff: string; shift: string; month?: string; date?: string; days?: number[]; all_days?: boolean }

/** Слить правку смен с ячейками месяца. Ошибки адресации — до записи; итог проверяет ядро. */
export function applyRosterSet(st: RosterState, a: RosterSetArgs, now = new Date()) {
  const { month, day } = resolveMonthDay(a, now);
  const n = daysIn(month);
  let days: number[];
  if (day !== undefined) days = [day];
  else if (a.days?.length) days = [...new Set(a.days)].sort((x, y) => x - y);
  else if (a.all_days) days = Array.from({ length: n }, (_, i) => i + 1);
  else throw new Error("укажите date (один день), days (список дней месяца) или all_days=true (весь месяц)");
  const bad = days.filter((d) => !Number.isInteger(d) || d < 1 || d > n);
  if (bad.length) throw new Error(`дни вне месяца ${month} (1..${n}): ${bad.join(", ")}`);
  const person = findStaff(st.config.staff, a.staff);
  const type = findShift(st.config.types, a.shift);
  const cells: Record<string, Record<string, string>> = JSON.parse(JSON.stringify(st.cells));
  const row = (cells[person.id] ??= {});
  let changed = 0;
  for (const d of days) {
    const was = row[String(d)] ?? "";
    if (was === type) continue;
    changed += 1;
    if (type) row[String(d)] = type; else delete row[String(d)];
  }
  if (!Object.keys(row).length) delete cells[person.id];
  const label = type ? st.config.types.find((t) => t.id === type)!.label : "выходной";
  return { month, cells, person: person.name, shift: label, days, changed };
}

export function registerScheduleTools(server: Pick<McpServer, "registerTool">, client: Client = core): void {
  const put = (path: string, body: unknown) => client.put(path, body);
  const tool = <S extends z.ZodRawShape>(name: string, title: string, description: string, inputSchema: S, handler: (a: z.infer<z.ZodObject<S>>) => Promise<unknown>) =>
    (server.registerTool as unknown as (n: string, c: unknown, h: (a: never) => Promise<unknown>) => unknown)(name, { title, description, inputSchema }, handler as never);

  tool(
    "opora_schedule_get", "Школьное расписание",
    "Школьное расписание Алисы целиком: дни, уроки (номер, время), паузы, предметы в ячейках и справочник предметов (цвет, учитель). " +
      "day — необязательно, один день (1..6 или Пн/Вт/Ср/Чт/Пт/Сб). id/title — какое расписание, если их несколько (иначе одно или все). " +
      "Номер урока считается только по урокам (паузы не нумеруются) — тот же номер принимает opora_schedule_update.",
    {
      day: z.union([z.string(), z.number()]).optional().describe("Один день: 1..6 или Пн/Вт/Ср/Чт/Пт/Сб"),
      id: z.string().uuid().optional().describe("id расписания"),
      title: z.string().max(120).optional().describe("Часть названия, например «Алиса»"),
    },
    async (a) => {
      const p = await pickSchedule(client, a, false);
      if (Array.isArray(p)) return ok({ schedules: p.map((x) => scheduleView(x, a.day)) });
      return ok(scheduleView(p, a.day));
    },
  );

  tool(
    "opora_schedule_update", "Правка школьного расписания",
    "Изменить отдельные ячейки школьного расписания: changes = [{day, lesson, subject?, note?}]. day — 1..6 или Пн…Сб; lesson — номер урока (как в opora_schedule_get, " +
      "паузы не считаются); subject — предмет (пустая строка очищает ячейку; лучше брать из справочника предметов — тогда есть цвет); note — заметка (кабинет, замена). " +
      "Паузы, время и справочник не меняются. Форму итога проверяет ядро; при ошибке ничего не записывается. Расписаний несколько — укажите id или title.",
    {
      changes: z.array(z.object({
        day: z.union([z.string(), z.number()]).describe("1..6 или Пн/Вт/Ср/Чт/Пт/Сб"),
        lesson: z.number().int().min(1).max(30).describe("Номер урока (1 = первый урок, паузы не считаются)"),
        subject: z.string().max(60).optional().describe("Предмет; пустая строка — очистить"),
        note: z.string().max(80).optional().describe("Заметка к ячейке; пустая строка — убрать"),
      }).refine((c) => c.subject !== undefined || c.note !== undefined, "нужен subject или note")).min(1).max(60),
      id: z.string().uuid().optional(),
      title: z.string().max(120).optional(),
    },
    async ({ changes, id, title }) => {
      const it = (await pickSchedule(client, { id, title }, true)) as SchedItem;
      const r = applyCellChanges(it.data, changes);
      const saved = (await put(`/api/schedule${query({ id: it.id })}`, { data: r.data })) as { updated_at?: string };
      return ok({ ok: true, id: it.id, title: it.title, updated_at: saved?.updated_at, changed: r.applied, warnings: r.warnings.length ? r.warnings : undefined });
    },
  );

  tool(
    "opora_roster_get", "График смен Флеге",
    "График смен Флеге за месяц: сотрудники, типы смен (Д день, Н ночь, О отпуск, К больничный — по справочнику), смены по дням и итоги по сотрудникам. " +
      "month — ГГГГ-ММ (по умолчанию текущий). date — ГГГГ-ММ-ДД: один день, кто в дневной и кто в ночной смене (поле work; ночная смена учитывается в день начала).",
    {
      month: MONTH.optional(),
      date: DATE.optional().describe("Один день: кто работает в какую смену"),
    },
    async (a) => {
      const { month, day } = resolveMonthDay(a);
      const st = (await client.get(`/api/roster${query({ month })}`)) as RosterState;
      return ok(day !== undefined ? rosterDay(st, day) : rosterView(st));
    },
  );

  tool(
    "opora_roster_set", "Поставить смену сотруднику",
    "Поставить или сменить смену сотруднику: staff (имя или id из opora_roster_get), shift (метка/название/id типа: Д, Н, О, К…; «выходной» — снять смену). " +
      "Один день — date (ГГГГ-ММ-ДД); несколько — month + days=[…]; весь месяц — month + all_days=true (перезапишет все дни сотрудника, подтверждайте у пользователя). " +
      "Другие сотрудники и дни не трогаются. Неизвестные сотрудник/смена и дни вне месяца — ошибка до записи; итог проверяет ядро.",
    {
      staff: z.string().min(1).max(60).describe("Имя или id сотрудника"),
      shift: z.string().max(40).describe("Смена: Д/Н/О/К или название; «выходной» — снять"),
      date: DATE.optional(),
      month: MONTH.optional(),
      days: z.array(z.number().int().min(1).max(31)).max(31).optional().describe("Дни месяца (вместе с month)"),
      all_days: z.boolean().optional().describe("Весь месяц (вместе с month)"),
    },
    async (a) => {
      const { month } = resolveMonthDay(a);
      const st = (await client.get(`/api/roster${query({ month })}`)) as RosterState;
      const r = applyRosterSet(st, { ...a, month });
      if (r.changed) await put(`/api/roster${query({ month: r.month })}`, { cells: r.cells });
      return ok({ ok: true, month: r.month, staff: r.person, shift: r.shift, days: r.days, changed: r.changed, unchanged: r.days.length - r.changed });
    },
  );
}
