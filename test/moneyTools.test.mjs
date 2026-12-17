// Деньги: контур scope (personal|business) в opora_money_add / opora_money_stats — prompt 2026-12-14.
// Ядро подменено фейком с той же семантикой, что /api/money и /api/money/stats (scope по умолчанию personal,
// бизнес-сводка — только business). Запуск: npm run test:money (после build).
import test from "node:test";
import assert from "node:assert/strict";

for (const k of ["OPORA_MCP_INBOUND_TOKEN", "OPORA_MCP_TOKEN", "OPORA_MCP_OAUTH_CLIENT_ID", "OPORA_MCP_OAUTH_CLIENT_SECRET", "OPORA_MCP_OAUTH_SIGNING_KEY", "OPORA_MCP_OAUTH_PASSWORD_HASH"]) process.env[k] ??= "test";
const { registerTools } = await import("../dist/tools.js");
const { INSTRUCTIONS, INSTRUCTIONS_VERSION } = await import("../dist/instructions.js");

function fakeCore() {
  const rows = [];
  const calls = [];
  const client = {
    async post(path, body) {
      calls.push({ m: "POST", path, body });
      assert.equal(path, "/api/money");
      const scope = body.scope === "business" ? "business" : "personal";
      const row = { id: `t${rows.length + 1}`, scope, kind: body.kind ?? "expense", amount_cents: Math.round(Number(body.amount) * 100),
        client: scope === "business" ? body.client ?? null : null, payment_status: scope === "business" ? body.payment_status ?? "paid" : null };
      rows.push(row);
      return { id: row.id, scope };
    },
    async get(path) {
      calls.push({ m: "GET", path });
      const u = new URL(path, "http://core");
      assert.equal(u.pathname, "/api/money/stats");
      if (u.searchParams.get("scope") === "business") {
        const b = rows.filter((r) => r.scope === "business");
        const paid = b.filter((r) => r.payment_status === "paid");
        const sum = (xs, k) => xs.filter((r) => r.kind === k).reduce((s, r) => s + r.amount_cents, 0);
        const clients = [...new Set(paid.map((r) => r.client))].map((c) => ({ client: c, income_cents: sum(paid.filter((r) => r.client === c), "income") }));
        return { scope: "business", income_cents: sum(paid, "income"), expense_cents: sum(paid, "expense"), clients, open_invoices: b.filter((r) => r.payment_status === "invoiced") };
      }
      const p = rows.filter((r) => r.scope === "personal");
      return { summary: { income_cents: p.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount_cents, 0), expense_cents: p.filter((r) => r.kind === "expense").reduce((s, r) => s + r.amount_cents, 0) } };
    },
    async patch() { throw new Error("не ожидается"); },
    async del() { throw new Error("не ожидается"); },
  };
  return { client, calls, rows };
}
function tools(client) {
  const map = new Map();
  registerTools({ registerTool: (n, def, h) => map.set(n, { def, h }) }, { client });
  return map;
}
const data = (res) => JSON.parse(res.content[0].text);

test("схемы: scope у add и stats необязательный (personal|business); client/project/payment_status у add", () => {
  const t = tools(fakeCore().client);
  const add = t.get("opora_money_add").def.inputSchema;
  const stats = t.get("opora_money_stats").def.inputSchema;
  assert.ok(add.scope.isOptional() && stats.scope.isOptional());
  assert.deepEqual(add.scope.unwrap().options, ["personal", "business"]);
  assert.deepEqual(add.payment_status.unwrap().options, ["invoiced", "paid"]);
  assert.ok(add.client.isOptional() && add.project.isOptional());
});

test("бизнес-приход с клиентом виден в business-stats и НЕ виден в personal-stats", async () => {
  const core = fakeCore();
  const t = tools(core.client);
  await t.get("opora_money_add").h({ text: "получил 1500 зарплата", kind: "income", amount: 1500 });
  await t.get("opora_money_add").h({ text: "получил 800 от Müller за ванную", kind: "income", amount: 800, scope: "business", client: "Müller GmbH", project: "Bad 2. OG" });

  const biz = core.calls.find((c) => c.m === "POST" && c.body.scope === "business");
  assert.equal(biz.body.client, "Müller GmbH");
  assert.equal(biz.body.project, "Bad 2. OG");
  assert.equal(biz.body.category, undefined, "у бизнес-записи нет категории");
  const fam = core.calls.find((c) => c.m === "POST" && c.body.scope === undefined);
  assert.ok(fam, "семейная запись уходит без scope — ядро ставит personal, как раньше");
  assert.equal(fam.body.client, undefined);

  const b = data(await t.get("opora_money_stats").h({ scope: "business" }));
  assert.ok(core.calls.at(-1).path.includes("scope=business"));
  assert.equal(b.income_cents, 80000);
  assert.deepEqual(b.clients, [{ client: "Müller GmbH", income_cents: 80000 }]);

  const p = data(await t.get("opora_money_stats").h({}));
  assert.ok(!core.calls.at(-1).path.includes("scope="), "без scope — прежний запрос");
  assert.equal(p.summary.income_cents, 150000, "бизнес-приход не попал в семейную сводку");
});

test("выставленный счёт — в неоплаченных, не в итоге", async () => {
  const core = fakeCore();
  const t = tools(core.client);
  await t.get("opora_money_add").h({ text: "выставил счёт Шульцу", kind: "income", amount: 1200, scope: "business", client: "Bäckerei Schulz", payment_status: "invoiced" });
  const b = data(await t.get("opora_money_stats").h({ scope: "business" }));
  assert.equal(b.income_cents, 0);
  assert.equal(b.open_invoices.length, 1);
});

test("инструкции: версия поднята, есть раздел про контур денег", () => {
  assert.ok(INSTRUCTIONS_VERSION >= "2026-12-14.1", INSTRUCTIONS_VERSION); // не ниже версии, где появился контур денег
  assert.match(INSTRUCTIONS, /ДЕНЬГИ: СЕМЬЯ И БИЗНЕС/);
  assert.match(INSTRUCTIONS, /scope=business/);
});
