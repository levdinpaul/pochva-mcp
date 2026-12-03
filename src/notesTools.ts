import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Инструменты раздела «Заметки» (prompt-9901). Тонкие обёртки над /api/notes/** opora-core:
 * RLS, проверка типа файла по magic bytes и лимит 15 МБ — в ядре. Здесь только форма аргументов
 * и (для opora_note_attach по URL) скачивание файла с теми же предварительными проверками.
 */
export const NOTE_FILE_MAX_BYTES = 15 * 1024 * 1024;

type Client = Pick<typeof core, "get" | "post" | "patch" | "del">;
type Fetch = typeof fetch;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;
const ID = z.string().uuid().describe("id заметки (UUID из opora_note_list / opora_note_search / opora_note_add)");

/** Адрес для скачивания: только https, без явных внутренних хостов (SSRF). */
export function checkFileUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("url: некорректный адрес");
  }
  if (u.protocol !== "https:") throw new Error("url: только https://");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    (h.includes(":") && (h === "::1" || /^(fc|fd|fe80|::ffff:)/.test(h))) || (!h.includes(".") && !h.includes(":"))
  ) {
    throw new Error("url: внутренние адреса запрещены");
  }
  return u;
}

/** Скачать файл по URL с лимитом размера (по заголовку и по факту), вернуть base64 и имя. */
export async function fetchAsBase64(raw: string, f: Fetch = fetch, max = NOTE_FILE_MAX_BYTES): Promise<{ data_base64: string; filename: string }> {
  const u = checkFileUrl(raw);
  const res = await f(u, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`url: сервер ответил ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max) throw new Error(`файл больше ${max / 1024 / 1024} МБ`);
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        throw new Error(`файл больше ${max / 1024 / 1024} МБ`);
      }
      chunks.push(value);
    }
  }
  if (total === 0) throw new Error("url: пустой файл");
  const name = decodeURIComponent(u.pathname.split("/").pop() || "file");
  return { data_base64: Buffer.concat(chunks).toString("base64"), filename: name };
}

export function registerNotesTools(server: Pick<McpServer, "registerTool">, client: Client = core, f: Fetch = fetch): void {
  server.registerTool(
    "opora_note_add",
    {
      title: "Новая заметка",
      description:
        "Создать заметку в разделе «Заметки» Опоры: свободный текст без даты и статуса (список покупок, мысль, инструкция, номер договора). " +
        "НЕ путать с задачей (opora_add type=task) и записью дневника (entry). Заметка личная — видит только владелец. " +
        "Пример: «запиши заметку: размеры окна 120×140» → title:«Размеры окна», body:«120×140».",
      inputSchema: {
        title: z.string().max(300).optional().describe("Заголовок (необязателен — тогда показывается первая строка текста)"),
        body: z.string().max(100000).optional().describe("Текст заметки, plain text / markdown-лайт: списки «- пункт», «1. пункт», «- [ ] пункт»"),
        category: z.string().max(60).optional().describe("Категория одной строкой, напр. «Дом», «Работа»"),
        tags: z.array(z.string()).max(30).optional().describe("Теги без «#», напр. [\"ремонт\", \"важное\"]"),
        pinned: z.boolean().optional().describe("Закрепить вверху списка"),
      },
    },
    async (a) => ok(await client.post("/api/notes", a)),
  );

  server.registerTool(
    "opora_note_list",
    {
      title: "Список заметок",
      description:
        "Список заметок: закреплённые сверху, затем по сортировке. Можно отфильтровать по категории или тегу; trash=true — корзина (удалённые). " +
        "Для поиска по словам используйте opora_note_search.",
      inputSchema: {
        sort: z.enum(["updated", "created", "title"]).optional().describe("updated — недавно изменённые (по умолчанию), created — новые, title — по названию"),
        category: z.string().optional().describe("Только эта категория"),
        tag: z.string().optional().describe("Только с этим тегом"),
        trash: z.boolean().optional().describe("true — показать корзину"),
        limit: z.number().int().min(1).max(500).optional().describe("Сколько вернуть (по умолчанию 200)"),
      },
    },
    async (a) => ok(await client.get(`/api/notes${query({ ...a, trash: a.trash ? 1 : undefined, facets: 1 })}`)),
  );

  server.registerTool(
    "opora_note_get",
    {
      title: "Открыть заметку",
      description: "Полная заметка по id: текст, категория, теги, вложения (метаданные) и задачи, созданные из неё.",
      inputSchema: { id: ID },
    },
    async ({ id }) => ok(await client.get(`/api/notes/${enc(id)}`)),
  );

  server.registerTool(
    "opora_note_update",
    {
      title: "Изменить заметку",
      description:
        "Изменить заметку: передавайте ТОЛЬКО меняемые поля. Чтобы «дописать пункт» в конец, используйте append — " +
        "текст добавится с новой строки, а если заметка — список («- …», «1. …», «- [ ] …»), пункт оформится так же. " +
        "Пример: «добавь в список покупок молоко» → найти заметку (opora_note_search «покупки») → append:«молоко». body заменяет текст ЦЕЛИКОМ.",
      inputSchema: {
        id: ID,
        title: z.string().max(300).optional().describe("Новый заголовок"),
        body: z.string().max(100000).optional().describe("Новый текст ЦЕЛИКОМ (заменяет старый)"),
        append: z.string().max(10000).optional().describe("Дописать пункт/строку в конец текста"),
        category: z.string().max(60).nullable().optional().describe("Категория (null — убрать)"),
        tags: z.array(z.string()).max(30).optional().describe("Теги целиком (заменяют старые)"),
        pinned: z.boolean().optional().describe("Закрепить / открепить"),
      },
    },
    async ({ id, ...rest }) => ok(await client.patch(`/api/notes/${enc(id)}`, rest)),
  );

  server.registerTool(
    "opora_note_delete",
    {
      title: "Удалить заметку (в корзину)",
      description: "Переместить заметку в корзину. Её можно вернуть через opora_note_restore. Навсегда инструмент не удаляет.",
      inputSchema: { id: ID },
    },
    async ({ id }) => ok(await client.del(`/api/notes/${enc(id)}`)),
  );

  server.registerTool(
    "opora_note_purge",
    {
      title: "Удалить заметку навсегда",
      description:
        "НЕОБРАТИМО удалить заметку вместе со всеми её вложениями. Работает ТОЛЬКО для заметки, уже лежащей в корзине " +
        "(сначала opora_note_delete; id — из opora_note_list с trash=true). Связанные задачи остаются (без связи с заметкой). " +
        "Успех: {id, purged:true, files_deleted}. Сбой хранилища: ошибка 502 с {purged:false, files_deleted, files_left} — заметка " +
        "остаётся в корзине, повторите вызов. Чужая или уже удалённая заметка → not_found.",
      inputSchema: { id: ID },
    },
    async ({ id }) => ok(await client.del(`/api/notes/${enc(id)}?purge=1`)),
  );

  server.registerTool(
    "opora_note_trash_empty",
    {
      title: "Очистить корзину заметок",
      description:
        "НЕОБРАТИМО удалить ВСЕ заметки из корзины вместе с вложениями. Активные заметки не затрагиваются. " +
        "Вызывать только по явной просьбе пользователя очистить корзину; confirm обязан быть true. " +
        "Ответ: {purged:N, failed:[{id,error}]} — заметки из failed остались в корзине, вызов можно повторить.",
      inputSchema: { confirm: z.literal(true).describe("Подтверждение необратимого действия: только true") },
    },
    async ({ confirm }) => ok(await client.post("/api/notes/trash/empty", { confirm })),
  );

  server.registerTool(
    "opora_note_restore",
    {
      title: "Восстановить заметку",
      description: "Вернуть заметку из корзины (id — из opora_note_list с trash=true).",
      inputSchema: { id: ID },
    },
    async ({ id }) => ok(await client.post(`/api/notes/${enc(id)}/restore`)),
  );

  server.registerTool(
    "opora_note_search",
    {
      title: "Поиск по заметкам",
      description:
        "Полнотекстовый поиск по заголовку и тексту заметок (русский/немецкий/английский, по началу слов; части слова тоже находятся). " +
        "Пример: «где я записал номер Steuer-ID» → q:«Steuer».",
      inputSchema: {
        q: z.string().min(1).describe("Слова для поиска"),
        trash: z.boolean().optional().describe("true — искать в корзине"),
      },
    },
    async ({ q, trash }) => ok(await client.get(`/api/notes/search${query({ q, trash: trash ? 1 : undefined })}`)),
  );

  server.registerTool(
    "opora_note_to_task",
    {
      title: "Задача из заметки",
      description:
        "Создать задачу из заметки (заметка остаётся, задача связана с ней). Текст по умолчанию — заголовок заметки. " +
        "priority: high — важная (большая) задача, normal — обычная. direction — код сферы (doc/home/lang/money/kids/self…), " +
        "не указан — первая активная сфера.",
      inputSchema: {
        id: ID,
        text: z.string().max(500).optional().describe("Текст задачи (по умолчанию — заголовок заметки)"),
        due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Срок YYYY-MM-DD"),
        direction: z.string().optional().describe("Код сферы задачи"),
        priority: z.enum(["normal", "high"]).optional().describe("Приоритет: normal (по умолчанию) или high"),
      },
    },
    async ({ id, ...rest }) => ok(await client.post(`/api/notes/${enc(id)}/to-task`, rest)),
  );

  server.registerTool(
    "opora_note_attach",
    {
      title: "Приложить файл к заметке",
      description:
        "Приложить к заметке фото/скриншот (JPEG, PNG, WebP, HEIC) или PDF до 15 МБ. Файл — base64 (data_base64) ИЛИ https-ссылка (url). " +
        "Тип проверяется по содержимому файла, а не по имени: подмена расширения будет отклонена.",
      inputSchema: {
        id: ID,
        data_base64: z.string().optional().describe("Содержимое файла в base64 (можно data:…;base64,…)"),
        url: z.string().url().optional().describe("https-ссылка на файл (вместо data_base64)"),
        filename: z.string().max(200).optional().describe("Имя файла для показа"),
      },
    },
    async ({ id, data_base64, url, filename }) => {
      if (!data_base64 === !url) throw new Error("нужен ровно один источник: data_base64 или url");
      let body: { data_base64: string; filename?: string };
      if (url) {
        const got = await fetchAsBase64(url, f);
        body = { data_base64: got.data_base64, filename: filename ?? got.filename };
      } else {
        const approx = Math.floor(((data_base64 as string).replace(/^data:[^,]*,/, "").length * 3) / 4);
        if (approx > NOTE_FILE_MAX_BYTES + 2) throw new Error(`файл больше ${NOTE_FILE_MAX_BYTES / 1024 / 1024} МБ`);
        body = { data_base64: data_base64 as string, filename };
      }
      return ok(await client.post(`/api/notes/${enc(id)}/attachments`, body));
    },
  );
}
