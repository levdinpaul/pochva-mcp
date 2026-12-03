import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { core } from "./coreClient.js";
import { INSTRUCTIONS, INSTRUCTIONS_VERSION } from "./instructions.js";

type Core = Pick<typeof core, "get" | "patch">;
function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

/** Инструменты prompt-9090: люди, настройки, инструкция. client — для тестов (мок ядра). */
export function registerRulesTools(server: Pick<McpServer, "registerTool">, client: Core = core): void {
  server.registerTool(
    "opora_get_instructions",
    {
      title: "Правила работы с Опорой",
      description:
        "Актуальная версия правил: какие инструменты для чего, задачи/события/заметки/дневник, личное и семейное, назначение человека, выбор сферы и категории, даты Europe/Berlin, конфликты, дубли, изменение и удаление. Прочитайте в начале работы или при сомнении.",
      inputSchema: {},
    },
    async () => ok({ version: INSTRUCTIONS_VERSION, instructions: INSTRUCTIONS }),
  );

  server.registerTool(
    "opora_people",
    {
      title: "Люди",
      description:
        "Список людей, которых можно назначить на задачу или событие (реальные id, имя, пространство: personal — мои, family — общие семейные). Только доступные текущему пользователю. Вызывайте перед назначением, если не уверены в имени; id передавайте в поле people у opora_add / opora_update / opora_batch.",
      inputSchema: {},
    },
    async () => ok(await client.get("/api/people")),
  );

  server.registerTool(
    "opora_get_preferences",
    {
      title: "Мои настройки",
      description:
        "Настройки ТОЛЬКО текущего пользователя: default_scope (куда класть новые задачи/события, если personal не указан: personal — личное, по умолчанию; family — семейное), есть ли семейное пространство, справочник сфер (коды для direction) и соответствие category→сфера. Чужие настройки недоступны.",
      inputSchema: {},
    },
    async () => ok(await client.get("/api/prefs")),
  );

  server.registerTool(
    "opora_set_preferences",
    {
      title: "Изменить мои настройки",
      description:
        "Сменить default_scope текущего пользователя. Вызывать только по прямой просьбе («клади всё в семейное по умолчанию»). Действует на НОВЫЕ записи; уже созданные не меняются.",
      inputSchema: {
        default_scope: z.enum(["personal", "family"]).describe("personal — новые записи личные (умолчание); family — семейные"),
      },
    },
    async (a) => ok(await client.patch("/api/prefs", a)),
  );
}
