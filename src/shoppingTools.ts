import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core, query } from "./coreClient.js";

/**
 * Инструменты раздела «Покупки». Тонкие обёртки над /api/shopping/** opora-core:
 * RLS, подбор из каталога и ожидаемая цена — в ядре. Удаления нет намеренно.
 */
type Client = Pick<typeof core, "get" | "post" | "patch">;

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

const enc = encodeURIComponent;

export function registerShoppingTools(server: Pick<McpServer, "registerTool">, client: Client = core): void {
  server.registerTool(
    "opora_shopping_list",
    {
      title: "Список покупок",
      description:
        "Активные (текущие) списки покупок с пунктами: у каждого списка id, название, дата и items (id пункта, название, qty, price, est — ожидаемая цена в центах, done — куплено). " +
        "Нужен для вопросов «что купить», «что в списке покупок»; id пунктов берите отсюда для opora_shopping_toggle, id списка — для opora_shopping_add.",
      inputSchema: {},
    },
    async () => ok(await client.get("/api/shopping")),
  );

  server.registerTool(
    "opora_shopping_add",
    {
      title: "Добавить в список покупок",
      description:
        "Добавить пункты в список покупок («купить молоко», «добавь хлеб и яйца»). Это раздел «Покупки», а НЕ задача (не opora_add). " +
        "Без list_id пункты идут в активный список (он создаётся, если его нет), названия сверяются с каталогом ранее купленного и получают ожидаемую цену. " +
        "list_id — id списка из opora_shopping_list, если нужен конкретный. До 100 пунктов за вызов.",
      inputSchema: {
        items: z
          .array(
            z.object({
              title: z.string().min(1).max(200).describe("Название товара, напр. «молоко»"),
              qty: z.number().positive().max(999).optional().describe("Количество (по умолчанию 1)"),
              price: z.number().min(0).max(1_000_000).optional().describe("Цена в евро, если известна"),
            }),
          )
          .min(1)
          .max(100)
          .describe("Пункты к добавлению"),
        list_id: z.string().uuid().optional().describe("id списка (UUID из opora_shopping_list); без него — активный список"),
      },
    },
    async (a) => ok(await client.post("/api/shopping", a)),
  );

  server.registerTool(
    "opora_shopping_toggle",
    {
      title: "Отметить купленное",
      description:
        "Отметить пункт списка покупок купленным (done=true) или снять отметку (done=false). " +
        "id пункта — из opora_shopping_list (items[].id). Пункт не удаляется.",
      inputSchema: {
        id: z.string().uuid().describe("id пункта (UUID из opora_shopping_list)"),
        done: z.boolean().describe("true — куплено, false — снять отметку"),
      },
    },
    async ({ id, done }) => ok(await client.patch(`/api/shopping/items/${enc(id)}`, { done })),
  );

  server.registerTool(
    "opora_shopping_archive",
    {
      title: "Архив покупок",
      description:
        "Архив прошлых списков покупок (свежие сверху) с пунктами и фактическими ценами — «что покупали раньше», «когда брали в последний раз». " +
        "Только чтение.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional().describe("Сколько списков вернуть (по умолчанию 40)"),
      },
    },
    async (a) => ok(await client.get(`/api/shopping/archive${query({ limit: a.limit })}`)),
  );
}
