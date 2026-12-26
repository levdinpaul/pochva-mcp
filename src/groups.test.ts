// npm test — группы шлюза (задача 9699): MCP_GROUPS, расширяемый список downstream (MCP_DOWNSTREAM_EXTRA).
import test from "node:test";
import assert from "node:assert/strict";

process.env.MCP_MODE = "gateway";
process.env.VESTORA_GW_CLIENT_ID ??= "test-gw";
process.env.VESTORA_GW_CLIENT_SECRET ??= "test-secret";
delete process.env.MCP_GROUPS;
delete process.env.MCP_DOWNSTREAM_EXTRA;

const { GW, parseGroups, downstreamDefs } = await import("./config.js");
const { buildApps, enabledScopes, SCOPE_CATALOG } = await import("./resource.js");
const { appOfTool, movedToolUrl } = await import("./downstream.js");
const { gatewayInstructions, GATEWAY_INSTRUCTIONS } = await import("./instructions.js");

const BRIDGE = JSON.stringify([
  {
    name: "bridge",
    url: "http://innovatoor-bridge:8790/api/internal/mcp",
    aud: "bridge",
    toolPrefixes: ["bridge_", "project_", "claude_"],
    scopePrefix: "bridge:",
    scopes: ["bridge:read", "bridge:write", "bridge:deploy"],
  },
]);

test("без MCP_GROUPS — все три группы, как раньше", () => {
  assert.deepEqual(GW.groups, ["opora", "fithilf", "lingua"]);
  assert.deepEqual(GW.downstream.map((d) => d.name), ["fithilf", "lingua"]);
  assert.equal(appOfTool("lingua_word_add"), "lingua");
  assert.equal(appOfTool("fithilf_get_today"), "fithilf");
  assert.equal(appOfTool("opora_add"), "opora");
  assert.equal(appOfTool("bridge_status"), null);
});

test("parseGroups: пробелы/регистр/дубли; неизвестная группа — ошибка", () => {
  const known = ["opora", "fithilf", "lingua"];
  assert.deepEqual(parseGroups(" Opora , fithilf,opora", known), ["opora", "fithilf"]);
  assert.deepEqual(parseGroups("", known), known);
  assert.throws(() => parseGroups("opora,bridge", known), /bridge/);
});

test("innovatoor (opora,fithilf): lingua_* — unknown, PRM без lingua", () => {
  const groups = ["opora", "fithilf"];
  assert.equal(appOfTool("lingua_word_add", groups), null);
  assert.equal(appOfTool("fithilf_get_today", groups), "fithilf");
  const s = enabledScopes(groups);
  assert.ok(s.includes("opora:delete") && s.includes("fit:settings:write"));
  assert.ok(!s.some((x) => x.startsWith("lingua:")));
});

test("MCP_DOWNSTREAM_EXTRA: группа bridge добавляется конфигом (без правки шлюза)", () => {
  const defs = downstreamDefs({ MCP_DOWNSTREAM_EXTRA: BRIDGE } as NodeJS.ProcessEnv);
  assert.deepEqual(defs.map((d) => d.name), ["fithilf", "lingua", "bridge"]);
  const groups = parseGroups("opora,fithilf,bridge", ["opora", ...defs.map((d) => d.name)]);
  for (const t of ["bridge_status", "project_list", "claude_run"]) assert.equal(appOfTool(t, groups, defs), "bridge");
  assert.equal(appOfTool("lingua_word_add", groups, defs), null);
  const apps = buildApps(defs);
  assert.deepEqual({ prefix: apps.bridge.prefix, aud: apps.bridge.aud }, { prefix: "bridge:", aud: "bridge" });
  assert.deepEqual(enabledScopes(groups, apps, [...SCOPE_CATALOG, "bridge:read", "bridge:write", "bridge:deploy"]).filter((s) => s.startsWith("bridge:")), ["bridge:read", "bridge:write", "bridge:deploy"]);
  const text = gatewayInstructions({ title: "Innovatoor", groups, prefixes: { bridge: ["bridge_", "project_", "claude_"] } });
  assert.match(text, /AI Bridge \(bridge_\*, project_\*, claude_\*\)/);
  assert.match(text, /--- РАЗРАБОТКА/);
  const t2 = gatewayInstructions({ title: "Innovatoor", groups: ["opora", "bridge", "leads"] });
  assert.match(t2, /--- ЗАЯВКИ \(leads_\*, lead_\*\) ---[\s\S]*только для владельца|Только для владельца/);
  assert.doesNotMatch(gatewayInstructions({ title: "Vestora", groups: ["opora"] }), /bridge_/);
});

test("MCP_DOWNSTREAM_EXTRA: битый JSON и неполная группа — ошибка старта", () => {
  assert.throws(() => downstreamDefs({ MCP_DOWNSTREAM_EXTRA: "{" } as NodeJS.ProcessEnv), /JSON/);
  assert.throws(() => downstreamDefs({ MCP_DOWNSTREAM_EXTRA: '[{"name":"bridge"}]' } as NodeJS.ProcessEnv), /неполная/);
  assert.throws(() => downstreamDefs({ MCP_DOWNSTREAM_EXTRA: '[{"name":"opora","url":"http://x","aud":"o","toolPrefixes":["x_"],"scopePrefix":"x:"}]' } as NodeJS.ProcessEnv), /неполная/);
});

test("инструкция: прежний текст для трёх групп; пометка — в начале", () => {
  assert.match(GATEWAY_INSTRUCTIONS, /^Vestora MCP — единый вход в приложения Vestora: Опора \(инструменты opora_\*\), FitHilf \(fithilf_\*\), Lingua \(lingua_\*\)\./);
  const t = gatewayInstructions({ title: "Vestora", groups: ["opora", "fithilf", "lingua"], notice: "X" });
  assert.equal(t, `ВАЖНО: X\n\n${GATEWAY_INSTRUCTIONS}`);
});

test("1006 фаза 2: vestoralife.de/mcp = только lingua — opora_*/fithilf_* → moved, PRM только lingua:*", () => {
  const groups = ["lingua"];
  const NEW = "https://innovatoor.de/app/mcp";
  assert.equal(appOfTool("opora_add", groups), null);
  assert.equal(appOfTool("fithilf_get_today", groups), null);
  assert.equal(appOfTool("lingua_word_add", groups), "lingua");
  assert.equal(movedToolUrl("opora_add", groups, NEW), NEW);
  assert.equal(movedToolUrl("fithilf_get_today", groups, NEW), NEW);
  assert.equal(movedToolUrl("lingua_word_add", groups, NEW), null, "lingua не переехала");
  assert.equal(movedToolUrl("bridge_status", groups, NEW), null, "чужие префиксы — unknown_tool");
  assert.equal(movedToolUrl("opora_add", groups, ""), null, "без MCP_MOVED_URL — прежнее поведение");
  assert.equal(movedToolUrl("opora_add", ["opora", "lingua"], NEW), null, "группа включена — маршрутизация как раньше");
  const s = enabledScopes(groups);
  assert.ok(s.length > 0 && s.every((x) => x.startsWith("lingua:")), s.join(" "));
  const t = gatewayInstructions({ title: "Vestora", groups, notice: "N" });
  assert.match(t, /^ВАЖНО: N/);
  assert.match(t, /moved/);
  assert.doesNotMatch(t, /--- ОПОРА ---/);
});
