import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";
import { fetchAsBase64 } from "./notesTools.js";

/**
 * Документы v2 (prompt-9770). Тонкие обёртки над /api/docs/** opora-core (контракт — pochva-core
 * src/lib/docs2/types.ts). Права, RLS, проверка типа файла, Drive и распознавание — в ядре.
 * Здесь: форма аргументов, три способа передать файл (file-param ChatGPT / base64 / url) и SSRF-проверка url.
 * Удаление документа и файла через MCP v2 не предусмотрено (есть общий opora_delete).
 */
export const DOC_BASE64_MAX_BYTES = 8 * 1024 * 1024;

type Client = Pick<typeof core, "get" | "post" | "patch" | "del">;
type Fetch = typeof fetch;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const ID = z.string().uuid().describe("id документа (UUID из opora_doc_search / opora_doc_list)");
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CATALOG = ["personal", "family", "work", "finance", "contracts", "insurance", "cars", "property", "health", "education", "other"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY = z
  .string()
  .min(1)
  .max(80)
  .describe(
    "Категория: код каталога (personal, family, work, finance, contracts (Договоры), insurance, cars, property, health, education, other) " +
      "ИЛИ название/id СВОЕЙ категории пользователя (например «Бизнес-план»; список — opora_doc_categories, новую создаёт opora_doc_category_save)",
  );
const SCOPE = z.enum(["personal", "family", "work"]);
const OWNERSHIP = z
  .enum(["personal", "family", "work"])
  .describe("Принадлежность (синоним scope): personal — личное (по умолчанию), work — РАБОЧЕЕ (видит только владелец), family — семейное, только по прямой просьбе");
const REMINDERS = z
  .array(z.object({ title: z.string().min(1).max(200), date: DATE.describe("Дата напоминания YYYY-MM-DD, не в прошлом") }))
  .max(20)
  .describe("Напоминания на произвольную дату: каждое станет задачей в «Задачах»");

interface CatalogEntry { id?: string; title?: string; scope?: string; archived?: boolean }

/** category: код каталога и uuid — как есть; иначе название своей категории → её id (подходящей по принадлежности документа). */
export async function resolveCategory(client: Pick<Client, "get">, value: string | undefined, scope?: string): Promise<string | undefined> {
  if (value === undefined) return undefined;
  if (CATALOG.includes(value) || UUID_RE.test(value)) return value;
  const r = (await client.get("/api/docs/categories")) as { custom?: CatalogEntry[] } | null;
  const want = scope === "family" ? "family" : "personal";
  const norm = value.trim().toLocaleLowerCase("ru");
  const hits = (r?.custom ?? []).filter((c) => !c.archived && String(c.title ?? "").toLocaleLowerCase("ru") === norm);
  const fit = hits.filter((c) => c.scope === want);
  const pick = fit[0] ?? (scope === undefined ? hits[0] : undefined);
  if (!pick?.id) {
    throw new Error(hits.length
      ? `категория «${value}» относится к другому пространству (личная/семейная): выберите категорию того же типа, что и документ`
      : `нет категории «${value}»: сначала создайте её через opora_doc_category_save (action=create) или возьмите из opora_doc_categories`);
  }
  return pick.id;
}

/** meta без пустых scope/category (обратная совместимость тел запросов). */
function withScope<T extends object>(meta: T, scope: string | undefined, category: string | undefined): Record<string, unknown> {
  const out = { ...meta } as Record<string, unknown>;
  if (scope !== undefined) out.scope = scope;
  if (category !== undefined) out.category = category;
  return out;
}

/** Принадлежность: ownership — синоним scope (ownership главнее). */
function scopeOf(a: { scope?: string; ownership?: string }): string | undefined {
  return a.ownership ?? a.scope;
}

/** Объект файла из ChatGPT (Apps SDK, `_meta["openai/fileParams"]`). */
export const FILE_PARAM = z
  .object({
    download_url: z.string().describe("Временная ссылка на файл (выдаёт ChatGPT)"),
    file_id: z.string().describe("id файла в ChatGPT"),
    mime_type: z.string().optional().describe("MIME-тип"),
    file_name: z.string().optional().describe("Имя файла"),
  })
  .describe("Файл из диалога ChatGPT");
const FILE_META = { "openai/fileParams": ["file"] };

const SOURCE_SHAPE = {
  file: FILE_PARAM.optional(),
  data_base64: z.string().optional().describe("Содержимое файла в base64 (до 8 МБ; можно data:…;base64,…)"),
  url: z.string().optional().describe("https-ссылка на файл (скачает сервер; внутренние адреса запрещены)"),
  filename: z.string().max(200).optional().describe("Имя файла (с расширением) — для data_base64/url"),
};

const META_SHAPE = {
  title: z.string().min(1).max(300).describe("Название документа"),
  category: CATEGORY.optional(),
  direction: z.string().optional().describe("Код сферы (doc/home/money/kids/self…)"),
  scope: SCOPE.optional().describe("personal (по умолчанию), work (рабочее) или family — семейное только по прямой просьбе"),
  ownership: OWNERSHIP.optional(),
  tags: z.array(z.string()).max(30).optional(),
  description: z.string().max(5000).optional(),
  kind: z.string().max(100).optional().describe("Тип: Паспорт, Договор, Полис…"),
  number: z.string().max(200).optional().describe("Номер документа"),
  authority: z.string().max(300).optional().describe("Организация/ведомство"),
  issued_on: DATE.optional().describe("Дата документа YYYY-MM-DD"),
  expires_on: DATE.optional().describe("Срок действия YYYY-MM-DD"),
  reminders: REMINDERS.optional(),
};

interface Src {
  file?: z.infer<typeof FILE_PARAM>;
  data_base64?: string;
  url?: string;
  filename?: string;
}

/** Ровно один источник файла → тело для ядра: {file, filename?} | {data_base64, filename}. */
export async function buildFileBody(a: Src, f: Fetch): Promise<Record<string, unknown>> {
  const n = [a.file, a.data_base64, a.url].filter((x) => x !== undefined && x !== "").length;
  if (n !== 1) throw new Error("нужен ровно один источник файла: file, data_base64 или url");
  if (a.file) return { file: a.file, filename: a.filename ?? a.file.file_name };
  if (a.url) {
    const got = await fetchAsBase64(a.url, f, DOC_BASE64_MAX_BYTES);
    return { data_base64: got.data_base64, filename: a.filename ?? got.filename };
  }
  const raw = (a.data_base64 as string).replace(/^data:[^,]*,/, "");
  if (Math.floor((raw.length * 3) / 4) > DOC_BASE64_MAX_BYTES + 2) throw new Error(`файл больше ${DOC_BASE64_MAX_BYTES / 1024 / 1024} МБ: используйте file или opora_doc_upload_start`);
  if (!a.filename) throw new Error("filename обязателен вместе с data_base64");
  return { data_base64: a.data_base64, filename: a.filename };
}

export function registerDocsTools(server: Pick<McpServer, "registerTool">, client: Client = core, f: Fetch = fetch): void {
  const reg = server.registerTool.bind(server) as (n: string, c: unknown, h: (a: never) => Promise<unknown>) => unknown;
  const tool = <S extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    inputSchema: S,
    handler: (a: z.infer<z.ZodObject<S>>) => Promise<unknown>,
    meta?: Record<string, unknown>,
  ) => reg(name, { title, description, inputSchema, ...(meta ? { _meta: meta } : {}) }, handler as never);

  tool(
    "opora_doc_search", "Поиск по документам",
    "Поиск по документам Опоры: названию, тегам и ТЕКСТУ внутри файлов (распознанному). Пример: «найди договор аренды» → q:«аренда». " +
      "state: valid/expiring/expired/none (срок действия).",
    {
      q: z.string().min(1).describe("Слова для поиска"),
      category: CATEGORY.optional(), scope: z.enum(["all", "personal", "family", "work"]).optional(),
      ownership: z.enum(["all", "personal", "family", "work"]).optional().describe("Синоним scope"),
      state: z.enum(["valid", "expiring", "expired", "none"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async ({ ownership, ...a }) => ok(await client.get(`/api/docs${query({ ...a, scope: ownership ?? a.scope, category: await resolveCategory(client, a.category) })}`)),
  );

  /* ── Google Диск целиком (drive.readonly у пользователя): только чтение, в библиотеку Опоры НЕ импортирует ── */
  const DRIVE_ID = z.string().regex(/^[A-Za-z0-9_-]{10,200}$/).describe("id файла Google Диска (из opora_drive_search)");
  const DRIVE_SCOPE_NOTE =
    "Нужен доступ «поиск по всему Диску». Ошибка drive_search_scope_missing → дайте пользователю connect_url " +
    "(открыть в браузере, войти в Опору, разрешить чтение Google Диска), после этого повторите вызов.";

  tool(
    "opora_drive_search", "Поиск на Google Диске",
    "Поиск по ВСЕМУ Google Диску пользователя (не только по библиотеке Опоры): по имени файла и полному тексту, включая общие диски. " +
      "Если opora_doc_search не нашёл — ищи на Google Диске этим инструментом. Пример: «Deutsch B1 learning state» → q:«03_learning_state». " +
      "Выдача: files[] {id, name, mimeType, webViewLink, modifiedTime, size}; nextPageToken — следующая страница. " +
      "Текст файла — opora_drive_read, метаданные — opora_drive_get_metadata. " + DRIVE_SCOPE_NOTE,
    {
      q: z.string().min(1).max(200).describe("Слова для поиска (часть имени файла или текста)"),
      page_token: z.string().max(2000).optional().describe("nextPageToken из прошлого ответа"),
      page_size: z.number().int().min(1).max(50).optional().describe("Сколько файлов вернуть (по умолчанию 20)"),
    },
    async ({ q, page_token, page_size }) => ok(await client.get(`/api/docs/drive/search${query({ q, pageToken: page_token, pageSize: page_size })}`)),
  );

  tool(
    "opora_drive_get_metadata", "Файл Google Диска: сведения",
    "Метаданные файла Google Диска по id: name, mimeType, modifiedTime, size, webViewLink. " + DRIVE_SCOPE_NOTE,
    { file_id: DRIVE_ID },
    async ({ file_id }) => ok(await client.get(`/api/docs/drive/files/${enc(file_id)}`)),
  );

  tool(
    "opora_drive_read", "Прочитать файл Google Диска",
    "Текст файла Google Диска (только чтение): Google Документы и Презентации — как текст, Таблицы — CSV (первый лист), PDF и .docx — извлечённый текст. " +
      "Окном: offset/limit в символах; next_offset ≠ null — есть продолжение. Честно смотрите status: unsupported/too_large/empty/error — текста нет, " +
      "не выдумывайте содержимое (дайте пользователю webViewLink). " + DRIVE_SCOPE_NOTE,
    {
      file_id: DRIVE_ID,
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100000).optional().describe("Символов за раз (по умолчанию 20000)"),
    },
    async ({ file_id, ...p }) => ok(await client.get(`/api/docs/drive/files/${enc(file_id)}/text${query(p)}`)),
  );

  /* ── Запись в Google Docs пользователя (scope Google drive, «Разрешить запись на Диск»): дописать / заменить / создать. Удаления нет ── */
  const DRIVE_WRITE_NOTE =
    "Нужен доступ «запись на Диск». Ошибка drive_write_scope_missing → дайте пользователю connect_url " +
    "(открыть в браузере, войти в Опору, разрешить Google доступ к Диску), после этого повторите вызов. " +
    "drive_unsupported — файл не Google Документ (PDF, Word, Таблицы не правятся).";
  const WRITE_TEXT = z.string().max(100000);

  tool(
    "opora_drive_doc_append", "Дописать в Google Документ",
    "Дописывает текст в КОНЕЦ Google Документа (например, новая запись журнала). Остальной текст не меняется. " +
      "newline_before=true (по умолчанию) — с новой строки. file_id — из opora_drive_search. " +
      "Выдача: id, name, webViewLink, modifiedTime. " + DRIVE_WRITE_NOTE,
    {
      file_id: DRIVE_ID,
      text: WRITE_TEXT.min(1).describe("Что дописать (до 100 000 символов)"),
      newline_before: z.boolean().optional().describe("Начать с новой строки (по умолчанию true)"),
    },
    async ({ file_id, text, newline_before }) =>
      ok(await client.post(`/api/docs/drive/files/${enc(file_id)}/append`, { text, newline_before: newline_before ?? true })),
  );

  tool(
    "opora_drive_doc_replace", "Заменить текст в Google Документе",
    "Заменяет ВСЕ вхождения find на replace в Google Документе (пустой replace — удалить фрагмент). " +
      "match_case=true — с учётом регистра (по умолчанию без). Перед заменой прочитайте документ (opora_drive_read) и берите find точно из текста. " +
      "Выдача: id, name, webViewLink, modifiedTime, occurrences_changed (0 — ничего не найдено, документ не изменён). " + DRIVE_WRITE_NOTE,
    {
      file_id: DRIVE_ID,
      find: WRITE_TEXT.min(1).describe("Какой текст искать"),
      replace: WRITE_TEXT.describe("На что заменить (может быть пустым)"),
      match_case: z.boolean().optional().describe("Учитывать регистр (по умолчанию false)"),
    },
    async ({ file_id, find, replace, match_case }) =>
      ok(await client.post(`/api/docs/drive/files/${enc(file_id)}/replace`, { find, replace, match_case: match_case ?? false })),
  );

  tool(
    "opora_drive_doc_create", "Создать Google Документ",
    "Создаёт НОВЫЙ Google Документ на Диске пользователя: name, необязательный начальный text, parent_id — id папки (без него — в корне «Мой диск»). " +
      "Пример: «заведи журнал по немецкому» → name:«Журнал Deutsch B1». Выдача: id, name, webViewLink, modifiedTime — дальше дописывайте через opora_drive_doc_append. " +
      DRIVE_WRITE_NOTE,
    {
      name: z.string().min(1).max(200).describe("Название документа"),
      text: WRITE_TEXT.optional().describe("Начальный текст (до 100 000 символов)"),
      parent_id: DRIVE_ID.optional().describe("id папки Google Диска (из opora_drive_search)"),
    },
    async ({ name, text, parent_id }) => ok(await client.post("/api/docs/drive/files", { name, text, parent_id })),
  );

  tool(
    "opora_doc_list", "Список документов",
    "Список документов с фильтрами и сортировкой (recent — недавние, title, expires — по сроку). Пример: «что у меня в Договорах» → category=contracts.",
    {
      category: CATEGORY.optional(), scope: z.enum(["all", "personal", "family", "work"]).optional(),
      ownership: z.enum(["all", "personal", "family", "work"]).optional().describe("Синоним scope; work — только рабочие"),
      starred: z.boolean().optional().describe("Только избранные"),
      sort: z.enum(["recent", "title", "expires"]).optional(),
      limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).optional(),
    },
    async ({ starred, ownership, ...a }) =>
      ok(await client.get(`/api/docs${query({ ...a, scope: ownership ?? a.scope, category: await resolveCategory(client, a.category), starred: starred ? 1 : undefined })}`)),
  );

  tool(
    "opora_doc_get", "Открыть документ",
    "Документ по id: метаданные, версии файла, связи (задачи/цели/события), статус синхронизации с Google Drive и распознавания.",
    { id: ID },
    async ({ id }) => ok(await client.get(`/api/docs/${enc(id)}`)),
  );

  tool(
    "opora_doc_text", "Текст документа",
    "Извлечённый текст документа (постранично: offset/limit). Честно смотрите status: queued/processing — текст ещё готовится, " +
      "unsupported/empty/error — текста нет; не выдумывайте содержимое. truncated=true — есть продолжение (увеличьте offset).",
    { id: ID, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(50000).optional() },
    async ({ id, ...p }) => ok(await client.get(`/api/docs/${enc(id)}/text${query(p)}`)),
  );

  tool(
    "opora_doc_link", "Временная ссылка на файл",
    "Временная ссылка на скачивание файла документа: действует 5 минут, привязана к файлу. НЕ публикуйте и не пересылайте её; " +
      "показывайте только самому пользователю. Без file_id — актуальная версия.",
    { id: ID, file_id: z.string().optional().describe("id файла (из opora_doc_get → versions[].file.id)") },
    async ({ id, file_id }) => ok(await client.post(`/api/docs/${enc(id)}/link-temp`, { file_id })),
  );

  const uploadDesc =
    "Создать документ с файлом и сохранить в Опоре. Файл — ровно ОДИН способ: file (файл из диалога ChatGPT), data_base64 (до 8 МБ) " +
    "или url (https). Больше 8 МБ или нет другого пути — opora_doc_upload_start. Пример: «Создай PDF-договор и сохрани в Опоре в «Договоры»» " +
    "→ opora_doc_upload category=contracts title=«Договор …». Тип файла проверяет сервер. Подтверждай пользователю сохранение ТОЛЬКО после ответа сервера с id; " +
    "ошибка — скажи как есть. Ответ: id, статус синхронизации с Drive и распознавания. " +
    "ДУБЛИ: если такой же файл (по содержимому) у пользователя уже сохранён, сервер НЕ создаёт второй документ и отвечает duplicate=true " +
    "(id и title в ответе — это СУЩЕСТВУЮЩИЙ документ, также existing_id/existing_title и message). Тогда скажи пользователю «такой файл уже есть: <название>» " +
    "и не говори, что создал новый документ. Только если пользователь явно просит именно копию — повтори вызов с allow_duplicate=true.";
const DUP_HINT = z.boolean().optional().describe("true — создать документ, даже если такой же файл уже есть (по умолчанию дубль не создаётся: ответ duplicate=true с существующим документом)");
  tool(
    "opora_doc_upload", "Сохранить документ с файлом", uploadDesc,
    { ...META_SHAPE, ...SOURCE_SHAPE, allow_duplicate: DUP_HINT },
    async (a) => {
      const { file, data_base64, url, filename, ownership, allow_duplicate, ...meta } = a;
      const body = await buildFileBody({ file, data_base64, url, filename }, f);
      const scope = scopeOf({ scope: meta.scope, ownership });
      return ok(await client.post("/api/docs/upload", { ...body, ...(allow_duplicate ? { allow_duplicate: true } : {}), meta: withScope(meta, scope, await resolveCategory(client, meta.category, scope)) }));
    },
    FILE_META,
  );

  tool(
    "opora_doc_upload_start", "Начать загрузку файла (сессия)",
    "Для клиентов, умеющих HTTP PUT (Claude Code, скрипты): вернёт одноразовый upload_url (10 минут). Загрузите байты файла методом PUT на upload_url, " +
      "затем вызовите opora_doc_upload_finalize. upload_url одноразовый и секретный: не показывайте посторонним, не сохраняйте в заметках. " +
      "mode=new — новый документ (meta), mode=version — новая версия существующего (document_id). " +
      "Дубли: если такой файл уже сохранён, opora_doc_upload_finalize вернёт duplicate=true с существующим документом (новый не создаётся); allow_duplicate=true — всё равно создать.",
    {
      mode: z.enum(["new", "version"]), document_id: z.string().uuid().optional().describe("Для mode=version"),
      allow_duplicate: DUP_HINT.describe("Для mode=new: создать документ, даже если такой файл уже есть"),
      filename: z.string().min(1).max(200), mime: z.string().optional(), size: z.number().int().positive().optional(),
      meta: z.object({ ...META_SHAPE, title: META_SHAPE.title.optional() }).optional().describe("Метаданные нового документа"),
    },
    async (a) => {
      const m = a.meta;
      const scope = m ? scopeOf(m) : undefined;
      const { ownership: _o, ...rest } = m ?? {};
      void _o;
      const meta = m ? withScope(rest, scope, await resolveCategory(client, m.category, scope)) : undefined;
      return ok(await client.post("/api/docs/upload-sessions", { ...a, meta }));
    },
  );

  tool(
    "opora_doc_upload_finalize", "Завершить загрузку файла",
    "Завершить сессию после PUT: сервер проверит файл и создаст документ/версию. Подтверждай сохранение только по ответу с id. " +
      "duplicate=true — такой файл уже был: НОВЫЙ документ не создан, в ответе существующий (existing_id/existing_title) — сообщи об этом пользователю. " +
      "unchanged=true (версия) — файл совпал с текущей версией, ничего не добавлено.",
    { session_id: z.string().min(1).describe("session_id из opora_doc_upload_start") },
    async ({ session_id }) => ok(await client.post(`/api/docs/upload-sessions/${enc(session_id)}/finalize`)),
  );

  tool(
    "opora_doc_update", "Изменить документ",
    "Изменить метаданные документа (без файла): передавайте ТОЛЬКО меняемые поля. Пример: «срок паспорта до 2031-05-01» → expires_on. " +
      "Новый файл — opora_doc_version_add. null очищает поле.",
    {
      id: ID,
      title: z.string().min(1).max(300).optional(), category: CATEGORY.optional(), direction: z.string().nullable().optional(),
      scope: z.enum(["personal", "work"]).optional().describe("Переключить личное ⇄ рабочее (перенос в семейное/из семейного не поддержан)"),
      ownership: z.enum(["personal", "work"]).optional().describe("Синоним scope"),
      tags: z.array(z.string()).max(30).optional(), description: z.string().max(5000).nullable().optional(),
      kind: z.string().max(100).nullable().optional(), number: z.string().max(200).nullable().optional(),
      authority: z.string().max(300).nullable().optional(), issued_on: DATE.nullable().optional(), expires_on: DATE.nullable().optional(),
      starred: z.boolean().optional(), expiry_threshold_days: z.number().int().min(1).max(365).nullable().optional(),
    },
    async ({ id, ownership, ...patch }) => {
      const scope = ownership ?? patch.scope;
      const body: Record<string, unknown> = { ...patch };
      if (scope) body.scope = scope;
      if (patch.category !== undefined) {
        const cur = scope === undefined && !CATALOG.includes(patch.category) && !UUID_RE.test(patch.category)
          ? ((await client.get(`/api/docs/${enc(id)}`)) as { scope?: string } | null)?.scope
          : undefined;
        body.category = await resolveCategory(client, patch.category, scope ?? cur);
      }
      return ok(await client.patch(`/api/docs/${enc(id)}`, body));
    },
  );

  tool(
    "opora_doc_version_list", "Версии документа",
    "Список версий файла документа (номер, комментарий, автор, статус Drive). Берётся из opora_doc_get.",
    { id: ID },
    async ({ id }) => {
      const d = (await client.get(`/api/docs/${enc(id)}`)) as { versions?: unknown[] } | null;
      return ok({ id, versions: d?.versions ?? [] });
    },
  );

  tool(
    "opora_doc_version_add", "Предложить новую версию файла",
    "Добавить НОВУЮ версию файла документа: комментарий (comment) обязателен — что изменилось. Старая версия СОХРАНЯЕТСЯ и доступна; " +
      "незаметной замены нет. Файл — один из способов: file, data_base64 (до 8 МБ) или url. Подтверждай только по ответу сервера. " +
      "Если файл совпал с ТЕКУЩЕЙ версией этого документа, ответ содержит unchanged=true (версия не добавлена) — скажи пользователю, что файл не изменился.",
    {
      id: ID, comment: z.string().min(1).max(1000).describe("Что изменилось в новой версии"), ...SOURCE_SHAPE,
    },
    async ({ id, comment, ...src }) => {
      const body = await buildFileBody(src, f);
      return ok(await client.post(`/api/docs/${enc(id)}/versions`, { ...body, comment }));
    },
    FILE_META,
  );

  const TYPE = z.enum(["task", "event", "goal", "note", "person", "transaction"]);
  tool(
    "opora_doc_links", "Связи документа",
    "С чем связан документ: задачи, события, цели, заметки, люди, операции.",
    { id: ID },
    async ({ id }) => ok(await client.get(`/api/docs/${enc(id)}/links`)),
  );
  tool(
    "opora_doc_link_add", "Связать документ",
    "Связать документ с задачей/событием/целью/заметкой/человеком/операцией. target_id берите из результатов чтения или opora_doc_link_targets, не выдумывайте.",
    { id: ID, target_type: TYPE, target_id: z.string().min(1) },
    async ({ id, ...b }) => ok(await client.post(`/api/docs/${enc(id)}/links`, b)),
  );
  tool(
    "opora_doc_link_remove", "Убрать связь документа",
    "Убрать связь (сам документ остаётся). link_id — из opora_doc_links.",
    { id: ID, link_id: z.string().min(1) },
    async ({ id, link_id }) => ok(await client.del(`/api/docs/${enc(id)}/links/${enc(link_id)}`)),
  );
  tool(
    "opora_doc_linked", "Документы цели/задачи",
    "Документы, привязанные к задаче/событию/цели/заметке/человеку. Пример: «какие документы у этой цели» → type=goal, id.",
    { type: TYPE, id: z.string().min(1).describe("id цели/задачи/…") },
    async (a) => ok(await client.get(`/api/docs/linked${query(a)}`)),
  );
  tool(
    "opora_doc_link_targets", "Что можно связать",
    "Поиск целей связывания (задачи, цели, события…) по названию — чтобы получить реальный target_id для opora_doc_link_add.",
    { type: TYPE, q: z.string().optional() },
    async (a) => ok(await client.get(`/api/docs/link-targets${query(a)}`)),
  );

  tool(
    "opora_doc_reminder", "Напоминания документа",
    "Напоминания к документу (каждое — обычная задача в «Задачах»; их может быть несколько). Варианты: " +
      "(1) days_before — «Продлить: …» за N дней до окончания срока (нужен expires_on; одно на документ); " +
      "(2) title + date — своё напоминание на произвольную дату (например «Проверить результаты 90-дневного плана», 2027-03-04); " +
      "(3) remove_reminder_id — снять напоминание (id из списка); (4) без параметров — список напоминаний документа. Повтор days_before не создаёт дубль.",
    {
      id: ID,
      days_before: z.number().int().min(1).max(365).optional(),
      title: z.string().min(1).max(200).optional().describe("Название своего напоминания (вместе с date)"),
      date: DATE.optional().describe("Дата своего напоминания YYYY-MM-DD, не в прошлом (вместе с title)"),
      remove_reminder_id: z.string().uuid().optional().describe("Снять напоминание: id из списка"),
    },
    async ({ id, days_before, title, date, remove_reminder_id }) => {
      const modes = [days_before !== undefined, title !== undefined || date !== undefined, remove_reminder_id !== undefined].filter(Boolean).length;
      if (modes > 1) throw new Error("укажите что-то одно: days_before, пару title+date или remove_reminder_id");
      if (remove_reminder_id) return ok(await client.del(`/api/docs/${enc(id)}/reminders/${enc(remove_reminder_id)}`));
      if (days_before !== undefined) return ok(await client.post(`/api/docs/${enc(id)}/reminder`, { days_before }));
      if (title !== undefined || date !== undefined) {
        if (!title || !date) throw new Error("для своего напоминания нужны и title, и date");
        return ok(await client.post(`/api/docs/${enc(id)}/reminders`, { title, date }));
      }
      return ok(await client.get(`/api/docs/${enc(id)}/reminders`));
    },
  );

  tool(
    "opora_doc_categories", "Категории документов",
    "Каталог категорий и СВОИ категории пользователя (личные — видит только он; семейные — вся семья): id, название, scope, archived, count. " +
      "Нужны, чтобы выбрать category для документа (название или id своей категории). Создание/переименование — opora_doc_category_save.",
    {},
    async () => ok(await client.get("/api/docs/categories")),
  );
  tool(
    "opora_doc_category_save", "Создать или изменить свою категорию",
    "Свои категории документов (например «Бизнес-план»): action=create (title, scope personal|family), rename (category_id, title), " +
      "archive / restore (category_id). Удалять нельзя: в архиве категория остаётся у документов, но выбрать её для новых нельзя. " +
      "Семейную создавайте только по прямой просьбе.",
    {
      action: z.enum(["create", "rename", "archive", "restore"]),
      title: z.string().min(1).max(60).optional().describe("Название (create, rename)"),
      scope: z.enum(["personal", "family"]).optional().describe("Для create: personal (по умолчанию) или family"),
      category_id: z.string().uuid().optional().describe("id своей категории (rename, archive, restore)"),
    },
    async ({ action, title, scope, category_id }) => {
      if (action === "create") {
        if (!title) throw new Error("title обязателен для create");
        return ok(await client.post("/api/docs/categories", { title, scope }));
      }
      if (!category_id) throw new Error("category_id обязателен");
      if (action === "rename") {
        if (!title) throw new Error("title обязателен для rename");
        return ok(await client.patch(`/api/docs/categories/${enc(category_id)}`, { title }));
      }
      return ok(await client.patch(`/api/docs/categories/${enc(category_id)}`, { archived: action === "archive" }));
    },
  );

  tool(
    "opora_doc_template_list", "Шаблоны документов",
    "Шаблоны для opora_doc_create_from_template: id, название, описание и поля (key, label, type, required). " +
      "Сейчас: blank (Пустой документ), plan90 (План на 90 дней), meeting (Протокол встречи), statement (Заявление).",
    {},
    async () => ok(await client.get("/api/docs/templates")),
  );
  tool(
    "opora_doc_create_from_template", "Создать документ по шаблону",
    "Создать НОВЫЙ PDF-документ по шаблону: сервер соберёт PDF (кириллица и умлауты поддерживаются) и сохранит как обычный документ " +
      "(версия 1, текст для поиска, копия в Google Drive, если подключён). Поля шаблона — values (key → текст; список полей: opora_doc_template_list); " +
      "даты YYYY-MM-DD, абзацы — с новой строки, строки «- пункт» станут списком. Пример: «составь план на 90 дней» → template=plan90, values={goal,start,month1…}. " +
      "title/category/scope необязательны (по умолчанию из шаблона; личное). add_reminder=true — напоминание шаблона (для plan90: проверить результаты через 90 дней). " +
      "Подтверждай пользователю создание ТОЛЬКО после ответа сервера с id.",
    {
      template: z.enum(["blank", "plan90", "meeting", "statement"]).describe("id шаблона из opora_doc_template_list"),
      values: z.record(z.string(), z.string()).describe("Значения полей шаблона: key → текст"),
      title: z.string().min(1).max(300).optional().describe("Название документа (иначе соберётся из шаблона)"),
      category: CATEGORY.optional(),
      scope: SCOPE.optional(),
      ownership: OWNERSHIP.optional(),
      direction: z.string().optional(),
      tags: z.array(z.string()).max(30).optional(),
      description: z.string().max(5000).optional(),
      expires_on: DATE.optional(),
      add_reminder: z.boolean().optional().describe("Создать напоминание шаблона (plan90: через 90 дней после старта)"),
      reminders: REMINDERS.optional(),
    },
    async ({ template, values, add_reminder, ownership, ...meta }) => {
      const scope = scopeOf({ scope: meta.scope, ownership });
      return ok(await client.post("/api/docs/from-template", {
        template, values, add_reminder,
        meta: withScope(meta, scope, await resolveCategory(client, meta.category, scope)),
      }));
    },
  );

  tool(
    "opora_doc_recognition", "Распознанные поля",
    "Что система распознала в документе (тип, организация, номер, даты, сумма) со статусом каждого поля. Это ПРЕДЛОЖЕНИЯ: " +
      "юридически значимые поля подтверждает пользователь в интерфейсе.",
    { id: ID },
    async ({ id }) => ok(await client.get(`/api/docs/${enc(id)}/recognition`)),
  );
  tool(
    "opora_doc_suggest_fix", "Предложить исправление поля",
    "Предложить исправленное значение распознанного поля (key: doc_type, title, organization, number, issued_on, expires_on, amount, currency, person, date). " +
      "Это только ПРЕДЛОЖЕНИЕ (action suggest): состояние поля не меняется, в карточку документа оно НЕ переносится — пользователь видит «Предложено ассистентом» и подтверждает в интерфейсе. " +
      "Юридически значимые поля (номер, сроки, суммы) сам не подтверждай.",
    {
      id: ID,
      key: z.enum(["doc_type", "title", "organization", "number", "issued_on", "expires_on", "amount", "currency", "person", "date"]),
      value: z.string().min(1).max(200),
    },
    async ({ id, key, value }) => ok(await client.post(`/api/docs/${enc(id)}/recognition`, { action: "suggest", key, value })),
  );
}
