# Graph Report - pochva-mcp  (2026-12-16)

## Corpus Check
- 44 files · ~43,422 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 5, .sample 1, .conf 1)

## Summary
- 550 nodes · 971 edges · 27 communities (26 shown, 1 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 7 edges (avg confidence: 0.95)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `032a8984`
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
- System Configuration and Groups
- compilerOptions
- e2e-gateway.mjs
- Core Client Infrastructure
- Instruction and Rule Management
- prompt-9090 — отчёт
- pochva-mcp
- Growth Tracking Tools
- pochva-mcp — remote-MCP над pochva-core (Опора / vestoralife)
- .claude/CLAUDE.md
- Note File Utilities
- Schedule Management

## God Nodes (most connected - your core abstractions)
1. `mountOAuth()` - 21 edges
2. `buildGatewayServer()` - 18 edges
3. `registerTools()` - 17 edges
4. `zod` - 17 edges
5. `scripts` - 15 edges
6. `query()` - 14 edges
7. `startGateway()` - 13 edges
8. `registerScheduleTools()` - 12 edges
9. `compilerOptions` - 12 edges
10. `@modelcontextprotocol/sdk` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Где что` --references--> `downstreamDefs()`  [INFERRED]
  FILE_MAP.md → src/config.ts
- `Где что` --references--> `startGateway()`  [INFERRED]
  FILE_MAP.md → src/server.ts
- `Где что` --references--> `collectKonto()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts
- `Где что` --references--> `metaOf()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts
- `Где что` --references--> `toErrorResult()`  [INFERRED]
  FILE_MAP.md → src/gateway.ts

## Import Cycles
- None detected.

## Communities (27 total, 1 thin omitted)

### Community 0 - "gateway.ts"
Cohesion: 0.07
Nodes (57): FILE_MAP — pochva-mcp (remote-MCP над API pochva-core), Где что, Куда НЕ ходить, GW, appOfTool(), Downstream, DownstreamApp, DownstreamError (+49 more)

### Community 1 - "server.ts"
Cohesion: 0.09
Nodes (30): RFC-6750, checkBearer(), DownstreamGroupDef, RemoteJwks, verifyRs256(), verifyAccessToken(), wwwAuthenticate(), AppDef (+22 more)

### Community 2 - "oauth.ts"
Cohesion: 0.10
Nodes (36): RFC-7591, RFC-8414, RFC-8707, RFC-9207, b64urlJson(), Jwk, signJwt(), verifyJwt() (+28 more)

### Community 3 - "scheduleTools.ts"
Cohesion: 0.09
Nodes (32): applyCellChanges(), applyRosterSet(), berlinMonth(), Cell, CellChange, CLEAR, Client, DATE (+24 more)

### Community 4 - "package.json"
Cohesion: 0.07
Nodes (34): dependencies, express@^5.1.0, @modelcontextprotocol/sdk@^1.29.0, description, devDependencies, tsx@^4.19.2, @types/express@^5.0.1, @types/node@^20 (+26 more)

### Community 5 - "gateway.test.mjs"
Cohesion: 0.10
Nodes (30): appStart(), at(), b64(), call(), canon(), CATALOG, decode(), evil (+22 more)

### Community 6 - "Goal Management Tools"
Cohesion: 0.11
Nodes (23): GoalSources, ALLOW_CONFLICT, CATEGORY, Client, DELETE, DELETE_TOOLS, EXCEPTIONS, IDEMPOTENCY_KEY (+15 more)

### Community 7 - "zod"
Cohesion: 0.10
Nodes (8): zod@^3.25.0, zod, BRIDGE, NAMES, cell(), empty(), ROSTER, SCHED

### Community 8 - "docsTools.ts"
Cohesion: 0.11
Nodes (21): CATALOG, CatalogEntry, CATEGORY, Client, DATE, DOC_BASE64_MAX_BYTES, Fetch, FILE_META (+13 more)

### Community 9 - "Token Exchange Client"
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

### Community 15 - "System Configuration and Groups"
Cohesion: 0.13
Nodes (14): CONFIG, DOWNSTREAM_ALL, downstreamDefs(), GROUPS, issuerList(), LOCAL_GROUPS, McpMode, MODE (+6 more)

### Community 16 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, declaration, esModuleInterop, module, moduleResolution, outDir, resolveJsonModule, rootDir (+5 more)

### Community 17 - "e2e-gateway.mjs"
Cohesion: 0.12
Nodes (9): authUrl, challenge, missing, names, reads, verifier, at(), b64() (+1 more)

### Community 18 - "Core Client Infrastructure"
Cohesion: 0.18
Nodes (11): core, CoreClientOptions, AREA, Client, DATE, HUB_CODE, METRIC_KEY, ok() (+3 more)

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

### Community 25 - "Note File Utilities"
Cohesion: 0.27
Nodes (9): buildFileBody(), checkFileUrl(), Client, Fetch, fetchAsBase64(), ID, NOTE_FILE_MAX_BYTES, ok() (+1 more)

### Community 26 - "Schedule Management"
Cohesion: 1.00
Nodes (3): query(), pickSchedule(), registerScheduleTools()

## Knowledge Gaps
- **11 isolated node(s):** `RFC-6750`, `RFC-9728`, `RFC-6749`, `RFC-9728`, `RFC-7591` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 274 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `zod` connect `zod` to `gateway.ts`, `scheduleTools.ts`, `package.json`, `Goal Management Tools`, `docsTools.ts`, `rulesTools.test.mjs`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `Note File Utilities`?**
  _High betweenness centrality (0.173) - this node is a cross-community bridge._
- **What connects `RFC-6750`, `RFC-9728`, `RFC-6749` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `gateway.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06558118498417007 - nodes in this community are weakly interconnected._
- **Why does `@modelcontextprotocol/sdk` connect `package.json` to `gateway.ts`, `server.ts`, `scheduleTools.ts`, `Goal Management Tools`, `docsTools.ts`, `Core Client Infrastructure`, `Instruction and Rule Management`, `Growth Tracking Tools`, `Note File Utilities`?**
  _High betweenness centrality (0.057) - this node is a cross-community bridge._
- **Should `server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.08906882591093117 - nodes in this community are weakly interconnected._
- **Should `oauth.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.09815078236130868 - nodes in this community are weakly interconnected._
- **Should `scheduleTools.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.08522727272727272 - nodes in this community are weakly interconnected._