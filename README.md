# pochva-mcp

**A thin, stateless MCP (Model Context Protocol) server** that bridges Claude AI and the Opora / Vestora Life personal life-tracker backend.

Dictate tasks, deadlines, and notes to Claude — it forwards them through this MCP server to the core API, which parses and stores them. The server never touches the database directly; all validation, RLS, and entity parsing live in the core.

## Architecture

```
Claude (phone / desktop)
        │  Bearer token (inbound)
        ▼
  pochva-mcp   ◄─── this repo
        │  Service token (outbound)
        ▼
  pochva-core API
        │
        ▼
  PostgreSQL
```

Two independent auth boundaries — compromising one token does not expose the other.

## Tools exposed to Claude

| Tool | Endpoint | Description |
|---|---|---|
| `pochva_ingest` | `POST /api/ingest` | Free-text → parsed entities (AI pipeline) |
| `pochva_add` | `POST /api/items` | Explicitly create task / deadline / document / event / entry |
| `pochva_list` | `GET /api/list` | List open items by direction/status |
| `pochva_close` | `POST /api/tasks/:id/close` | Close a task |
| `pochva_digest` | `GET /api/digest` | What's urgent today |
| `pochva_doc_add` | `POST /api/documents` | Add a document (metadata) |
| `pochva_doc_expiring` | `GET /api/documents/expiring` | Documents expiring within N days |

Documents v2 (`opora_doc_*`, prompt-9770; read tools = scope `opora:read`, others `opora:write`; no delete tools):

| Tool | Endpoint | Description |
|---|---|---|
| `opora_doc_search / opora_doc_list` | `GET /api/docs` | Search / list documents |
| `opora_doc_get / opora_doc_version_list` | `GET /api/docs/:id` | Document detail / versions |
| `opora_doc_text` | `GET /api/docs/:id/text` | Extracted text (status honest) |
| `opora_doc_link` | `POST /api/docs/:id/link-temp` | Temp download link (5 min) |
| `opora_doc_upload` | `POST /api/docs/upload` | New document + file (file param / base64 / url) |
| `opora_doc_upload_start / _finalize` | `POST /api/docs/upload-sessions[/:sid/finalize]` | One-time PUT upload session |
| `opora_doc_update` | `PATCH /api/docs/:id` | Edit metadata |
| `opora_doc_version_add` | `POST /api/docs/:id/versions` | Propose new version (comment required, old kept) |
| `opora_doc_links / _link_add / _link_remove` | `GET/POST /api/docs/:id/links, DELETE …/links/:linkId` | Document links |
| `opora_doc_linked / opora_doc_link_targets` | `GET /api/docs/linked, /api/docs/link-targets` | Docs of a task/goal; link target search |
| `opora_doc_reminder` | `POST /api/docs/:id/reminder` (days_before), `GET/POST /api/docs/:id/reminders`, `DELETE …/reminders/:rid` | Several reminders per document: renewal (days_before), custom date (title+date), remove, list |
| `opora_doc_categories / opora_doc_category_save` | `GET/POST /api/docs/categories`, `PATCH /api/docs/categories/:id` | User categories: list, create, rename, archive/restore (no delete) |
| `opora_doc_template_list / opora_doc_create_from_template` | `GET /api/docs/templates`, `POST /api/docs/from-template` | Document templates; server renders a PDF (Cyrillic) and stores it as a normal document |
| `opora_doc_recognition / opora_doc_suggest_fix` | `GET / POST /api/docs/:id/recognition {action:suggest}` | Recognized fields; suggestion only (never /apply) |

## Stack

- **Runtime:** Node.js 20, TypeScript
- **MCP transport:** Streamable HTTP (stateless) via `@modelcontextprotocol/sdk`
- **Deployment:** Docker, behind nginx reverse proxy
- **Auth:** Bearer tokens (SHA-256), OAuth 2.0 for Claude connector

## Quick start

```bash
git clone https://github.com/levdinpaul/pochva-mcp.git
cd pochva-mcp
npm install
cp sample.txt myconfig   # rename .env.sample → fill in your tokens
npm run dev              # listens on :8788, POST /mcp
```

See `.env.sample` for all required environment variables.

## Security

- Inbound token (Claude → MCP) and outbound service token (MCP → core) are separate and independently revocable.
- The server port is never exposed publicly — only routed via nginx at `https://your-domain/mcp`.
- No request body or personal data is written to logs (only the fact of each call is audited).

## License

MIT © Pavel Levdin — https://pavellevdin.ru
