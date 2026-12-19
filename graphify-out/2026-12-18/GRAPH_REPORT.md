# Graph Report - pochva-mcp  (2026-12-18)

## Corpus Check
- 52 files · ~47,700 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 5, .sample 1, .conf 1)

## Summary
- 593 nodes · 1069 edges · 31 communities (30 shown, 1 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 7 edges (avg confidence: 0.95)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d2b6953a`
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
- Token Exchange Client
- gen-oauth-secrets.mjs
- e2e-oauth.mjs
- pochva-mcp
- rulesTools.test.mjs
- retry.ts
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
- ref_node_crypto
- downstream.ts
- notesTools.ts
- remindersTools.ts
- sectionsTools.ts
- @modelcontextprotocol/sdk

## God Nodes (most connected - your core abstractions)
1. `zod` - 25 edges
2. `query()` - 22 edges
3. `mountOAuth()` - 21 edges
4. `registerTools()` - 20 edges
5. `scripts` - 19 edges
6. `buildGatewayServer()` - 18 edges
7. `@modelcontextprotocol/sdk` - 16 edges
8. `core` - 13 edges
9. `startGateway()` - 13 edges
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

## Communities (31 total, 1 thin omitted)

### Community 0 - "gateway.ts"
Cohesion: 0.08
Nodes (51): FILE_MAP — pochva-mcp (remote-MCP над API pochva-core), Где что, Куда НЕ ходить, downstreamDefs(), appOfTool(), ToolResult, buildGatewayServer(), callDownstream() (+43 more)

### Community 1 - "server.ts"
Cohesion: 0.05
Nodes (47): RFC-6750, express@^5.1.0, express, checkBearer(), DOWNSTREAM_ALL, DownstreamGroupDef, GROUPS, GW (+39 more)

### Community 2 - "oauth.ts"
Cohesion: 0.10
Nodes (36): RFC-7591, RFC-8414, RFC-8707, RFC-9207, b64urlJson(), Jwk, signJwt(), verifyJwt() (+28 more)

### Community 3 - "scheduleTools.ts"
Cohesion: 0.09
Nodes (34): applyCellChanges(), applyRosterSet(), berlinMonth(), Cell, CellChange, CLEAR, Client, DATE (+26 more)

### Community 4 - "package.json"
Cohesion: 0.07
Nodes (33): description, devDependencies, tsx@^4.19.2, @types/express@^5.0.1, @types/node@^20, typescript@^5.7.3, name, private (+25 more)

### Community 5 - "gateway.test.mjs"
Cohesion: 0.10
Nodes (30): appStart(), at(), b64(), call(), canon(), CATALOG, decode(), evil (+22 more)

### Community 6 - "Goal Management Tools"
Cohesion: 0.11
Nodes (22): GoalSources, ALLOW_CONFLICT, CATEGORY, Client, DELETE, DELETE_TOOLS, EXCEPTIONS, IDEMPOTENCY_KEY (+14 more)

### Community 7 - "zod"
Cohesion: 0.08
Nodes (10): zod, BRIDGE, NAMES, NAMES, cell(), empty(), ROSTER, SCHED (+2 more)

### Community 8 - "docsTools.ts"
Cohesion: 0.11
Nodes (22): buildFileBody(), CATALOG, CatalogEntry, CATEGORY, Client, DATE, DOC_BASE64_MAX_BYTES, Fetch (+14 more)

### Community 9 - "Token Exchange Client"
Cohesion: 0.15
Nodes (13): RFC-8693, canonicalJson(), Entry, ExchangeClient, ExchangeError, ExchangeOptions, ExchangeRequest, operationHash() (+5 more)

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

### Community 14 - "retry.ts"
Cohesion: 0.19
Nodes (12): CoreError, createCoreClient(), call(), once(), backoffDelay(), BASE_DELAY_MS, fetchWithRetry(), MAX_ATTEMPTS (+4 more)

### Community 15 - "coreClient.ts"
Cohesion: 0.33
Nodes (7): CONFIG, core, CoreClientOptions, query(), Client, ok(), registerShoppingTools()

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
Cohesion: 0.20
Nodes (10): Client, COLOR, DATE, GOAL_AREA, GROWTH_READ_TOOLS, LANG, ok(), OUTCOME (+2 more)

### Community 23 - "pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)"
Cohesion: 0.29
Nodes (6): graphify, pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife), Команды, Правила, Прод и деплой, Стек

### Community 25 - "ref_node_crypto"
Cohesion: 0.33
Nodes (3): at(), b64(), pair

### Community 26 - "downstream.ts"
Cohesion: 0.16
Nodes (14): DownstreamApp, DownstreamError, DownstreamUnauthorized, endpoint(), normalizeResult(), parseRpcBody(), pickSafe(), Post (+6 more)

### Community 27 - "notesTools.ts"
Cohesion: 0.31
Nodes (8): checkFileUrl(), Client, Fetch, fetchAsBase64(), ID, NOTE_FILE_MAX_BYTES, ok(), registerNotesTools()

### Community 28 - "remindersTools.ts"
Cohesion: 0.38
Nodes (6): Client, ok(), registerRemindersTools(), REMINDERS_DELETE_TOOLS, REMINDERS_READ_TOOLS, uuid()

### Community 29 - "sectionsTools.ts"
Cohesion: 0.47
Nodes (5): Client, ok(), registerSectionsTools(), SECTIONS_READ_TOOLS, uuid()

### Community 30 - "@modelcontextprotocol/sdk"
Cohesion: 0.50
Nodes (4): dependencies, @modelcontextprotocol/sdk@^1.29.0, zod@^3.25.0, @modelcontextprotocol/sdk

## Knowledge Gaps
- **11 isolated node(s):** `RFC-9728`, `RFC-8693`, `RFC-9207`, `RFC-7591`, `RFC-8707` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 293 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `zod` connect `zod` to `gateway.ts`, `scheduleTools.ts`, `package.json`, `Goal Management Tools`, `docsTools.ts`, `rulesTools.test.mjs`, `coreClient.ts`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `notesTools.ts`, `remindersTools.ts`, `sectionsTools.ts`, `@modelcontextprotocol/sdk`?**
  _High betweenness centrality (0.200) - this node is a cross-community bridge._
- **What connects `RFC-9728`, `RFC-8693`, `RFC-9207` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `gateway.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07609427609427609 - nodes in this community are weakly interconnected._
- **Why does `@modelcontextprotocol/sdk` connect `@modelcontextprotocol/sdk` to `gateway.ts`, `server.ts`, `scheduleTools.ts`, `package.json`, `Goal Management Tools`, `docsTools.ts`, `coreClient.ts`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `notesTools.ts`, `remindersTools.ts`, `sectionsTools.ts`?**
  _High betweenness centrality (0.060) - this node is a cross-community bridge._
- **Should `server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.054098360655737705 - nodes in this community are weakly interconnected._
- **Should `oauth.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09815078236130868 - nodes in this community are weakly interconnected._
- **Should `scheduleTools.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09243697478991597 - nodes in this community are weakly interconnected._