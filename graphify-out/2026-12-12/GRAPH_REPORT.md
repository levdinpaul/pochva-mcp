# Graph Report - pochva-mcp  (2026-12-12)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 497 nodes · 867 edges · 25 communities (24 shown, 1 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.95)
- Token cost: 4,000 input · 209 output

## Graph Freshness
- Built from commit: `c6c25d65`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- gateway.ts
- server.ts
- oauth.ts
- scheduleTools.ts
- package.json
- gateway.test.mjs
- tools.ts
- zod
- docsTools.ts
- exchange.ts
- gen-oauth-secrets.mjs
- e2e-oauth.mjs
- pochva-mcp
- rulesTools.test.mjs
- retry.ts
- goalsTools.ts
- compilerOptions
- e2e-gateway.mjs
- growthTools.ts
- notesTools.ts
- prompt-9090 — отчёт
- pochva-mcp
- rulesTools.ts
- pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)
- .claude/CLAUDE.md

## God Nodes (most connected - your core abstractions)
1. `mountOAuth()` - 21 edges
2. `registerTools()` - 17 edges
3. `buildGatewayServer()` - 16 edges
4. `zod` - 16 edges
5. `query()` - 14 edges
6. `scripts` - 14 edges
7. `startGateway()` - 13 edges
8. `registerScheduleTools()` - 12 edges
9. `compilerOptions` - 12 edges
10. `@modelcontextprotocol/sdk` - 11 edges

## Surprising Connections (you probably didn't know these)
- `Где что` --references--> `goalSourcesFromScopes()`  [INFERRED]
  FILE_MAP.md → src/goalsTools.ts
- `Где что` --references--> `startGateway()`  [INFERRED]
  FILE_MAP.md → src/server.ts
- `GatewayDeps` --references--> `ExchangeClient`  [EXTRACTED]
  src/gateway.ts → src/exchange.ts
- `startGateway()` --calls--> `ExchangeClient`  [EXTRACTED]
  src/server.ts → src/exchange.ts
- `startGateway()` --calls--> `Downstream`  [EXTRACTED]
  src/server.ts → src/downstream.ts

## Import Cycles
- None detected.

## Communities (25 total, 1 thin omitted)

### Community 0 - "gateway.ts"
Cohesion: 0.09
Nodes (40): GW, appOfTool(), Downstream, DownstreamApp, DownstreamError, DownstreamUnauthorized, endpoint(), normalizeResult() (+32 more)

### Community 1 - "server.ts"
Cohesion: 0.07
Nodes (35): RFC-6750, FILE_MAP — pochva-mcp (remote-MCP над API pochva-core), Где что, Куда НЕ ходить, checkBearer(), CONFIG, McpMode, MODE (+27 more)

### Community 2 - "oauth.ts"
Cohesion: 0.10
Nodes (36): RFC-7591, RFC-8414, RFC-8707, RFC-9207, b64urlJson(), Jwk, signJwt(), verifyJwt() (+28 more)

### Community 3 - "scheduleTools.ts"
Cohesion: 0.09
Nodes (34): applyCellChanges(), applyRosterSet(), berlinMonth(), Cell, CellChange, CLEAR, Client, DATE (+26 more)

### Community 4 - "package.json"
Cohesion: 0.07
Nodes (33): dependencies, express@^5.1.0, @modelcontextprotocol/sdk@^1.29.0, description, devDependencies, tsx@^4.19.2, @types/express@^5.0.1, @types/node@^20 (+25 more)

### Community 5 - "gateway.test.mjs"
Cohesion: 0.12
Nodes (23): at(), b64(), call(), canon(), CATALOG, decode(), evil, exchange() (+15 more)

### Community 6 - "tools.ts"
Cohesion: 0.11
Nodes (22): GoalSources, ALLOW_CONFLICT, CATEGORY, Client, DELETE, DELETE_TOOLS, EXCEPTIONS, IDEMPOTENCY_KEY (+14 more)

### Community 7 - "zod"
Cohesion: 0.13
Nodes (7): zod@^3.25.0, zod, NAMES, cell(), empty(), ROSTER, SCHED

### Community 8 - "docsTools.ts"
Cohesion: 0.11
Nodes (21): CATALOG, CatalogEntry, CATEGORY, Client, DATE, DOC_BASE64_MAX_BYTES, Fetch, FILE_META (+13 more)

### Community 9 - "exchange.ts"
Cohesion: 0.16
Nodes (12): RFC-8693, canonicalJson(), Entry, ExchangeClient, ExchangeError, ExchangeOptions, ExchangeRequest, operationHash() (+4 more)

### Community 10 - "gen-oauth-secrets.mjs"
Cohesion: 0.11
Nodes (17): block, clientSecret, ENV_PATH, FORCE, getVal(), HANDOVER, hash, HERE (+9 more)

### Community 11 - "e2e-oauth.mjs"
Cohesion: 0.12
Nodes (9): [CONN_HOST, CONN_PORT], ENV, FORM_HDR, H, HANDOVER, HERE, initBody, ISSUER (+1 more)

### Community 12 - "pochva-mcp"
Cohesion: 0.12
Nodes (15): pochva-core, networks, vl-network, condition, build, container_name, depends_on, env_file (+7 more)

### Community 13 - "rulesTools.test.mjs"
Cohesion: 0.13
Nodes (7): app, fetch(), hash, reg(), salt, sock, srv

### Community 14 - "retry.ts"
Cohesion: 0.19
Nodes (12): CoreError, createCoreClient(), call(), once(), backoffDelay(), BASE_DELAY_MS, fetchWithRetry(), MAX_ATTEMPTS (+4 more)

### Community 15 - "goalsTools.ts"
Cohesion: 0.19
Nodes (12): core, CoreClientOptions, query(), AREA, Client, DATE, HUB_CODE, METRIC_KEY (+4 more)

### Community 16 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, declaration, esModuleInterop, module, moduleResolution, outDir, resolveJsonModule, rootDir (+5 more)

### Community 17 - "e2e-gateway.mjs"
Cohesion: 0.17
Nodes (6): authUrl, challenge, missing, names, reads, verifier

### Community 18 - "growthTools.ts"
Cohesion: 0.20
Nodes (10): Client, COLOR, DATE, GOAL_AREA, GROWTH_READ_TOOLS, LANG, ok(), OUTCOME (+2 more)

### Community 19 - "notesTools.ts"
Cohesion: 0.27
Nodes (9): buildFileBody(), checkFileUrl(), Client, Fetch, fetchAsBase64(), ID, NOTE_FILE_MAX_BYTES, ok() (+1 more)

### Community 20 - "prompt-9090 — отчёт"
Cohesion: 0.22
Nodes (8): 1. Найденные поля и справочники (ничего нового не изобретено), 2. Изменения в ядре (pochva-core), 3. Изменения в MCP (pochva-mcp), 4. ChatGPT (по документации OpenAI, developers.openai.com/apps-sdk/build/auth, 03.12.2026), 5. Тесты (реально выполнены), 6. Что обновить в подключениях, 7. Шаги деплоя (НЕ выполнены), prompt-9090 — отчёт

### Community 21 - "pochva-mcp"
Cohesion: 0.25
Nodes (7): Architecture, License, pochva-mcp, Quick start, Security, Stack, Tools exposed to Claude

### Community 22 - "rulesTools.ts"
Cohesion: 0.36
Nodes (6): GATEWAY_INSTRUCTIONS, INSTRUCTIONS, INSTRUCTIONS_VERSION, Core, ok(), registerRulesTools()

### Community 23 - "pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)"
Cohesion: 0.29
Nodes (6): graphify, pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife), Команды, Правила, Прод и деплой, Стек

## Knowledge Gaps
- **11 isolated node(s):** `RFC-6750`, `RFC-9728`, `RFC-9728`, `RFC-6749`, `RFC-7591` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 250 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `zod` connect `zod` to `gateway.ts`, `scheduleTools.ts`, `package.json`, `tools.ts`, `docsTools.ts`, `rulesTools.test.mjs`, `goalsTools.ts`, `growthTools.ts`, `notesTools.ts`, `rulesTools.ts`?**
  _High betweenness centrality (0.191) - this node is a cross-community bridge._
- **What connects `RFC-6750`, `RFC-9728`, `RFC-9728` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `gateway.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09397163120567376 - nodes in this community are weakly interconnected._
- **Why does `@modelcontextprotocol/sdk` connect `package.json` to `gateway.ts`, `server.ts`, `scheduleTools.ts`, `tools.ts`, `docsTools.ts`, `goalsTools.ts`, `growthTools.ts`, `notesTools.ts`, `rulesTools.ts`?**
  _High betweenness centrality (0.060) - this node is a cross-community bridge._
- **Should `server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07030527289546716 - nodes in this community are weakly interconnected._
- **Should `oauth.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09815078236130868 - nodes in this community are weakly interconnected._
- **Should `scheduleTools.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09243697478991597 - nodes in this community are weakly interconnected._