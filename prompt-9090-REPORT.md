# prompt-9090 — отчёт

Ветки `mcp-rules` (не смержены, не задеплоены, миграции на прод НЕ применялись):
- pochva-mcp: worktree `~/pochva-mcp-wt-9090`
- pochva-core: worktree `~/pochva-core-wt-9090` (коммит 333e666)

## 1. Найденные поля и справочники (ничего нового не изобретено)
- **«Чья запись / кого касается»** — ось «Люди» кабинета: `categories kind='person'` + связи `item_categories` (миграции 0008/0073; в UI — выбор людей в форме задачи/термина, `repo.setItemAxes`, `QuickAdd`, `TaskDetail`, `EventDetail`). Это метки, не учётные записи. Легаси `people/item_people` снесены (0074). Новой системы пользователей нет.
- **Сфера** — справочник `directions` (на пространство; коды doc/home/lang/money/kids/self + свои) и колонка `direction`.
- **Категория** — 8 значений из 0093 (`language_education, work, health, family, finance, growth, documents, home`), соответствие `CATEGORY_TO_DIRECTION` в `planning/core.ts`.
- **Личное/семейное** — `space_id` записи (`app_personal_space_id()` / `app_family_space_id()`), параметр `personal`.
- **Настройки пользователя** — колонки `users` (как `display_name`, 0081; RLS `p_users`).

## 2. Изменения в ядре (pochva-core)
- Миграция `0095_mcp_rules.sql` (аддитивная, откат `down/0095_mcp_rules.down.sql`): `users.new_item_scope` ('personal'|'family', по умолчанию 'personal') + колоночные GRANT. Старые записи не меняются.
- `src/lib/planning/people.ts`: список людей, разбор id/имени (точное → по вхождению; 0 или >1 совпадений → ошибка со списком вариантов), назначение с проверкой `item_space_writable` (нет права → 403), чтение людей, настройка, справочник сфер.
- `planning/store.ts`: поле `people`/`person` в create/update задачи и события (в т.ч. через `opora_batch`; людей резолвим ДО записи — ошибка ничего не создаёт); новые записи без явного `personal` идут по настройке пользователя (по умолчанию личные); изменённое вхождение серии наследует людей; `agenda` и `repo.listOpen` возвращают `people` (у событий в `listOpen` добавлен `direction`). `SPACE_EXPR` получил запасной `app_space_id()`.
- API: `GET /api/people`, `GET/PATCH /api/prefs`; `apiroute` отдаёт 403 для ошибок с `httpStatus=403`.
- Веб-интерфейс (кабинет) не менялся: умолчание действует только на канал MCP; переключателя в «Настройках» кабинета нет (меняется через `opora_set_preferences`).

## 3. Изменения в MCP (pochva-mcp)
Новые инструменты: `opora_people`, `opora_get_preferences`, `opora_set_preferences`, `opora_get_instructions`.
Изменены: `opora_add` / `opora_update` / `opora_batch` (поле `people`, понятные описания `personal` и `category` с правилами выбора, требование category/direction у задачи), `opora_list` (описание).
Инструкция: ЕДИНЫЙ источник `src/instructions.ts` → поле `instructions` при initialize (`server.ts`) и `opora_get_instructions`. Настройки: `users.new_item_scope` в БД ядра.
Авто-сфера: правила врач→health и т.д. — в описании `category` и в инструкции; неуверенно → спросить; новых категорий нет.

## 4. ChatGPT (по документации OpenAI, developers.openai.com/apps-sdk/build/auth, 03.12.2026)
ChatGPT использует DCR (или CIMD), PKCE S256, передаёт `resource`; redirect: при объявленном RFC 9207 `iss` — фиксированный `https://chatgpt.com/connector_platform_oauth_redirect`, иначе `https://chatgpt.com/connector/oauth/{callback_id}`. Сделано в `oauth.ts`/`config.ts`:
- `POST /register` (RFC 7591): принимает ТОЛЬКО redirect_uris из allowlist; ничего не хранит — `client_id` это подписанный JWT со списком redirect (рестарт не рвёт подключение); клиент публичный (PKCE обязателен).
- allowlist: Claude (как было) + точные `chatgpt.com/connector_platform_oauth_redirect`, `platform.openai.com/apps-manage/oauth` + строгий шаблон `https://chatgpt.com/connector/oauth/[A-Za-z0-9_-]+` (без query/порта/`..`).
- `iss` в ответе авторизации + `authorization_response_iss_parameter_supported`, `registration_endpoint` в метаданных, проверка `resource`; refresh привязан к клиенту. Статический клиент Claude работает как раньше (секрет обязателен).
- Ограничение: точный набор redirect-ов ChatGPT берёт у себя; по документации «точный URI из страницы MCP-сервера нужно внести в allowlist» — если ChatGPT покажет иной URI, добавить в `config.ts`. Практическое подключение к ChatGPT НЕ проверялось (нет доступа к аккаунту).
- **Однопользовательность**: на уровне MCP по-прежнему один владелец (`ownerSub`, одна кодовая фраза) и ОДИН сервисный токен ядра, привязанный к одному пользователю ядра (`auth_api_token_user`). Разграничение «настройки одного не видны другому» держит ядро: все запросы идут под `userId` токена, настройки — строка `users` под RLS (проверено тестом). Многопользовательский MCP потребует токена ядра на пользователя и привязки OAuth-субъекта — в этой задаче не делалось.

## 5. Тесты (реально выполнены)
- core `npm run test:rules-db` (embedded PG14, все миграции, роль opora_app + RLS): 8/8 — личный термин + авто-сфера (health→self, finance→money); задача для человека по имени/id и чтение people; неоднозначность/неизвестное/чужой id/пакет; список людей (свои+семейные, у другого члена семьи только общие); семейное по явному personal:false; настройки не затрагивают чужие аккаунты и старые записи (UPDATE чужой строки = 0 строк), явный personal побеждает; нет дублей (idempotency, люди не меняются при повторе), справочник сфер; чужая запись недоступна (404).
- core `test:planning` 7/7, `test:planning-db` 6/6, `tsc --noEmit` без ошибок.
- mcp `npm run test:rules` 6/6: маршруты новых инструментов, инструкция при initialize и tools/list (InMemory-клиент, 2 независимых подключения, без дублей имён), схемы people/personal, OAuth: DCR, отказ чужим redirect (7 вариантов), полный поток code+PKCE+iss для обоих redirect ChatGPT, refresh, привязка refresh к клиенту, Claude без секрета → 401. `npm test` 5/5, `test:notes` 7/7, `tsc` чисто.
- НЕ проверено: сквозной прогон MCP→HTTP ядра (тесты MCP используют мок ядра, тесты ядра — прямой вызов store, а не HTTP-маршруты Next); живое подключение ChatGPT/Claude; UI. loopback TCP в песочнице закрыт — OAuth-тест идёт через unix-сокет.

## 6. Что обновить в подключениях
- Claude: ничего менять в настройках; переподключить/обновить список инструментов (новые 4 инструмента + instructions).
- ChatGPT: Settings → Connectors → developer mode → Create: URL `https://d.pavellevdin.ru/mcp`, OAuth (DCR подхватится автоматически), на экране согласия ввести кодовую фразу владельца. Если ChatGPT сообщит иной redirect_uri — прислать, добавить в `config.ts`.
- nginx: убедиться, что `/register` и `/.well-known/*` проксируются на контейнер (сейчас в `deploy/nginx-mcp-location.conf` проверить location'ы: если проксируются только `/mcp`, `/authorize`, `/token`, добавить `/register`).

## 7. Шаги деплоя (НЕ выполнены)
1. Мерж `mcp-rules` в обоих репо.
2. Бэкап БД (`pochva-db-backup.sh`), применить `db/migrations/0095_mcp_rules.sql` (аддитивная).
3. `~/bin/deploy` ядра (Next) → затем `~/bin/deploy pochva-mcp`.
4. Добавить `/register` в nginx (см. выше), reload.
5. Проверка: `initialize` отдаёт instructions; `opora_people`, `opora_get_preferences`; тестовая задача без `personal` → личная; удалить тестовые записи.
