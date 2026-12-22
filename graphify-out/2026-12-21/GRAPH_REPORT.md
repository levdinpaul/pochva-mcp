# Graph Report - pochva-mcp  (2026-12-21)

## Corpus Check
- 54 files · ~49,359 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 5, .sample 1, .conf 1)

## Summary
- 605 nodes · 1091 edges · 30 communities (27 shown, 3 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 8 edges (avg confidence: 0.94)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `43f8b288`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- gateway.ts
- server.ts
- oauth.ts
- scheduleTools.ts
- package.json
- gateway.test.mjs
- Goal Management Tools
- zod
- docsTools.ts
- General Utility Functions
- gen-oauth-secrets.mjs
- e2e-oauth.mjs
- pochva-mcp
- rulesTools.test.mjs
- Configuration and Group Definitions
- coreClient.ts
- compilerOptions
- e2e-gateway.mjs
- Core Client Infrastructure
- Instruction and Rule Management
- prompt-9090 — отчёт
- pochva-mcp
- Growth Tracking Tools
- pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)
- .claude/CLAUDE.md
- exchange.ts
- remindersTools.ts
- sectionsTools.ts

## God Nodes (most connected - your core abstractions)
1. `zod` - 25 edges
2. `query()` - 22 edges
3. `mountOAuth()` - 21 edges
4. `registerTools()` - 21 edges
5. `buildGatewayServer()` - 19 edges
6. `scripts` - 19 edges
7. `@modelcontextprotocol/sdk` - 16 edges
8. `startGateway()` - 13 edges
9. `core` - 13 edges
10. `registerScheduleTools()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Где что` --references--> `downstreamDefs()`  [INFERRED]
  FILE_MAP.md → src/config.ts
- `Где что` --references--> `startGateway()`  [INFERRED]
  FILE_MAP.md → src/server.ts
- `Где что` --references--> `toErrorResult()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts
- `Где что` --references--> `collectKonto()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts
- `Где что` --references--> `metaOf()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts

## Import Cycles
- None detected.

## Communities (30 total, 3 thin omitted)

### Community 0 - "gateway.ts"
Cohesion: 0.06
Nodes (61): FILE_MAP — pochva-mcp (remote-MCP над API pochva-core), Где что, Куда НЕ ходить, appOfTool(), Downstream, DownstreamApp, DownstreamError, DownstreamUnauthorized (+53 more)

### Community 1 - "server.ts"
Cohesion: 0.06
Nodes (44): RFC-6750, RFC-9728, checkBearer(), DOWNSTREAM_ALL, downstreamDefs(), DownstreamGroupDef, GROUPS, GW (+36 more)

### Community 2 - "oauth.ts"
Cohesion: 0.10
Nodes (36): RFC-7591, RFC-8414, RFC-8707, RFC-9207, b64urlJson(), Jwk, signJwt(), verifyJwt() (+28 more)

### Community 3 - "scheduleTools.ts"
Cohesion: 0.07
Nodes (43): query(), ANN, Client, day, MAIL_TOOLS, ok(), registerMailTools(), UNTRUSTED (+35 more)

### Community 4 - "package.json"
Cohesion: 0.06
Nodes (39): dependencies, express@^5.1.0, @modelcontextprotocol/sdk@^1.29.0, zod@^3.25.0, description, devDependencies, tsx@^4.19.2, @types/express@^5.0.1 (+31 more)

### Community 5 - "gateway.test.mjs"
Cohesion: 0.10
Nodes (30): appStart(), at(), b64(), call(), canon(), CATALOG, decode(), evil (+22 more)

### Community 6 - "Goal Management Tools"
Cohesion: 0.12
Nodes (17): GoalSources, ALLOW_CONFLICT, CATEGORY, Client, DELETE, DELETE_TOOLS, EXCEPTIONS, IDEMPOTENCY_KEY (+9 more)

### Community 7 - "zod"
Cohesion: 0.06
Nodes (14): zod, BRIDGE, at(), b64(), pair, GROWTH, NAMES, NAMES (+6 more)

### Community 8 - "docsTools.ts"
Cohesion: 0.08
Nodes (30): buildFileBody(), CATALOG, CatalogEntry, CATEGORY, Client, DATE, DOC_BASE64_MAX_BYTES, Fetch (+22 more)

### Community 9 - "General Utility Functions"
Cohesion: 0.40
Nodes (5): ok(), parseMoneyText(), registerTools(), withMeta(), withoutIrreversible()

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
Cohesion: 0.14
Nodes (7): app, fetch(), hash, reg(), salt, sock, srv

### Community 14 - "Configuration and Group Definitions"
Cohesion: 0.17
Nodes (14): CONFIG, CoreClientOptions, CoreError, createCoreClient(), call(), once(), backoffDelay(), BASE_DELAY_MS (+6 more)

### Community 15 - "coreClient.ts"
Cohesion: 0.50
Nodes (4): core, Client, ok(), registerShoppingTools()

### Community 16 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, declaration, esModuleInterop, module, moduleResolution, outDir, resolveJsonModule, rootDir (+5 more)

### Community 17 - "e2e-gateway.mjs"
Cohesion: 0.18
Nodes (6): authUrl, challenge, missing, names, reads, verifier

### Community 18 - "Core Client Infrastructure"
Cohesion: 0.22
Nodes (9): AREA, Client, DATE, HUB_CODE, METRIC_KEY, ok(), registerGoalsTools(), UUID (+1 more)

### Community 19 - "Instruction and Rule Management"
Cohesion: 0.21
Nodes (10): BRIDGE_INSTRUCTIONS, GATEWAY_INSTRUCTIONS, GROUP_LABEL, INSTRUCTIONS, INSTRUCTIONS_VERSION, KONTO_INSTRUCTIONS, LEADS_INSTRUCTIONS, Core (+2 more)

### Community 20 - "prompt-9090 — отчёт"
Cohesion: 0.22
Nodes (8): 1. Найденные поля и справочники (ничего нового не изобретено), 2. Изменения в ядре (pochva-core), 3. Изменения в MCP (pochva-mcp), 4. ChatGPT (по документации OpenAI, developers.openai.com/apps-sdk/build/auth, 03.12.2026), 5. Тесты (реально выполнены), 6. Что обновить в подключениях, 7. Шаги деплоя (НЕ выполнены), prompt-9090 — отчёт

### Community 21 - "pochva-mcp"
Cohesion: 0.25
Nodes (7): Architecture, License, pochva-mcp, Quick start, Security, Stack, Tools exposed to Claude

### Community 22 - "Growth Tracking Tools"
Cohesion: 0.17
Nodes (15): arr(), buildDevelopment(), Client, COLOR, DATE, GOAL_AREA, GROWTH_READ_TOOLS, LANG (+7 more)

### Community 23 - "pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)"
Cohesion: 0.29
Nodes (6): graphify, pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife), Команды, Правила, Прод и деплой, Стек

### Community 27 - "exchange.ts"
Cohesion: 0.16
Nodes (12): RFC-8693, canonicalJson(), Entry, ExchangeClient, ExchangeError, ExchangeOptions, ExchangeRequest, operationHash() (+4 more)

### Community 28 - "remindersTools.ts"
Cohesion: 0.38
Nodes (6): Client, ok(), registerRemindersTools(), REMINDERS_DELETE_TOOLS, REMINDERS_READ_TOOLS, uuid()

### Community 29 - "sectionsTools.ts"
Cohesion: 0.47
Nodes (5): Client, ok(), registerSectionsTools(), SECTIONS_READ_TOOLS, uuid()

## Knowledge Gaps
- **11 isolated node(s):** `RFC-9728`, `RFC-6750`, `RFC-8693`, `RFC-9728`, `RFC-6749` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 298 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `zod` connect `zod` to `gateway.ts`, `scheduleTools.ts`, `package.json`, `Goal Management Tools`, `docsTools.ts`, `rulesTools.test.mjs`, `coreClient.ts`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `File System and Mail Testing`, `remindersTools.ts`, `sectionsTools.ts`?**
  _High betweenness centrality (0.203) - this node is a cross-community bridge._
- **What connects `RFC-9728`, `RFC-6750`, `RFC-8693` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `gateway.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.061569416498993966 - nodes in this community are weakly interconnected._
- **Why does `@modelcontextprotocol/sdk` connect `package.json` to `gateway.ts`, `server.ts`, `scheduleTools.ts`, `Goal Management Tools`, `docsTools.ts`, `coreClient.ts`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `remindersTools.ts`, `sectionsTools.ts`?**
  _High betweenness centrality (0.060) - this node is a cross-community bridge._
- **Should `server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05844155844155844 - nodes in this community are weakly interconnected._
- **Should `oauth.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09815078236130868 - nodes in this community are weakly interconnected._
- **Should `scheduleTools.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.0707070707070707 - nodes in this community are weakly interconnected._