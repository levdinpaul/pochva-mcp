// opora_day / opora_plan (один день) возвращают блок development («Моё развитие») — задача «что на сегодня».
// Запуск: npm run build && node --test test/dayDevelopment.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerTools } = await import("../dist/tools.js");
const { INSTRUCTIONS } = await import("../dist/instructions.js");

const TODAY = "2026-12-18";
const GROWTH = {
  today: {
    date: TODAY,
    tasks: [
      { task_id: "t1", text: "Сдать отчёт", due: TODAY, overdue: false, in_sprint: true },
      { task_id: "t2", text: "Старое дело", due: "2026-12-15", overdue: true, in_sprint: true },
    ],
    practices: [{ practice_id: "p1", text: "Зарядка", done: true }, { practice_id: "p2", text: "Немецкий", done: false }],
    events: [],
  },
  overdue: { items: [{ task_id: "t2", text: "Старое дело", due: "2026-12-15" }, { task_id: "t3", text: "Ещё просрочено", due: "2026-12-10" }], all_tasks_overdue: 2 },
  sprint: { id: "s1", title: "Спринт 3", phase: "active", day: 4, total: 10, starts_on: "2026-12-15", ends_on: "2026-12-24", snapshot: undefined },
  cycle: { checkpoints: [{ task_id: "c1", text: "Этап 1", due: "2026-12-12", overdue: true }, { task_id: "c2", text: "Этап 2", due: "2026-12-30", overdue: false }] },
};

function setup(growth = GROWTH, growthFails = false) {
  const tools = new Map();
  const calls = [];
  const get = async (path) => {
    calls.push(path);
    if (path.startsWith("/api/growth")) { if (growthFails) throw new Error("boom"); return growth; }
    return { items: [path] };
  };
  registerTools({ registerTool: (n, def, h) => tools.set(n, { def, h }) }, { client: { get, post: get, patch: get, del: get, put: get }, withMeta: true });
  const run = async (name, args) => JSON.parse((await tools.get(name).h(args)).content[0].text);
  return { run, calls };
}

test("opora_day: возвращает development (практики с done, сроки сегодня, просроченное, спринт N из M, контрольная точка)", async () => {
  const { run } = setup();
  const r = await run("opora_day", {});
  assert.deepEqual(r.items, ["/api/entries"]); // исходный ответ сохранён
  const d = r.development;
  assert.equal(d.date, TODAY);
  assert.deepEqual(d.practices.map((p) => [p.text, p.done]), [["Зарядка", true], ["Немецкий", false]]);
  assert.deepEqual(d.tasks_due_today.map((t) => t.task_id), ["t1"]);
  assert.deepEqual(d.tasks_overdue.map((t) => t.task_id).sort(), ["t2", "t3"]); // без дублей
  assert.deepEqual([d.sprint.title, d.sprint.day, d.sprint.total], ["Спринт 3", 4, 10]);
  assert.equal(d.next_checkpoint.task_id, "c2"); // ближайшая непросроченная
});

test("opora_day: дата не сегодня → development: null; сбой развития не ломает ответ", async () => {
  assert.equal((await setup().run("opora_day", { date: "2026-12-01" })).development, null);
  const r = await setup(GROWTH, true).run("opora_day", {});
  assert.deepEqual(r.items, ["/api/entries"]);
  assert.equal(r.development, null);
});

test("opora_plan: один день — с development; диапазон — без", async () => {
  const { run } = setup();
  assert.ok((await run("opora_plan", { from: TODAY })).development);
  assert.ok((await run("opora_plan", { from: TODAY, to: TODAY })).development);
  assert.equal("development" in (await run("opora_plan", { from: TODAY, to: "2026-12-20" })), false);
});

test("инструкции: правило «что на сегодня» — всё вместе", () => {
  assert.match(INSTRUCTIONS, /Что на сегодня[\s\S]{0,80}ВСЁ вместе/);
  assert.match(INSTRUCTIONS, /по одному, ничего не пропуская/);
});
