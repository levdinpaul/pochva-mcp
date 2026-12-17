# FILE_MAP — pochva-mcp (remote-MCP над API pochva-core)
Карта «тема -> путь». Порядок работы: эта карта -> Grep/Glob -> точечный Read (файлы >200 строк — offset/limit).
Обновлено: 2026-10-27 (prompt-31). Новое место в коде -> добавить строку сюда.

## Где что
- Точка входа/HTTP-сервер -> `src/server.ts` (express, Streamable HTTP `/mcp`, rate limit)
- MCP-tools (opora_*/pochva_*) -> `src/tools.ts` (описания tools -> вызовы REST ядра)
- Деньги: семья/бизнес (prompt 2026-12-14) -> `src/tools.ts` opora_money_add/opora_money_stats, параметр `scope` personal|business (+ client/project/payment_status у add), правила — раздел «ДЕНЬГИ: СЕМЬЯ И БИЗНЕС» в `src/instructions.ts`; тесты `npm run test:money`
- Правила MCP (prompt-9090): единый источник инструкции -> `src/instructions.ts` (initialize.instructions + `opora_get_instructions`); инструменты people/prefs -> `src/rulesTools.ts`; OAuth для ChatGPT (DCR `/register`, iss, allowlist) -> `src/oauth.ts`, `src/config.ts`; тесты `npm run test:rules`
- Gateway (prompt-9103, `MCP_MODE=gateway`): HTTP-вход -> `src/server.ts` (`startGateway`); resource server/PRM/401 -> `src/resource.ts`; RS256+JWKS -> `src/jwt.ts`; token exchange, operation_hash -> `src/exchange.ts`; прокси FitHilf/Lingua -> `src/downstream.ts`; сборка MCP-сервера, scope-фильтр, step-up, ошибки -> `src/gateway.ts`; тесты `npm run test:gateway`, e2e `scripts/e2e-gateway.mjs`
- Vestora Goals (цели, этапы, время, переносы, обзор) -> `src/goalsTools.ts` (opora_goal_*, opora_time_*, opora_task_due_history; обзор берёт FitHilf/Lingua только по скоупам подключения — `goalSourcesFromScopes`); тесты `npm run test:goals`
- Покупки (opora_shopping_list/add/toggle/archive, удаления нет) -> `src/shoppingTools.ts` → `/api/shopping/**` ядра; тесты `npm run test:shopping`
- Почта ТОЛЬКО ЧТЕНИЕ (opora_mail_accounts/search/read; задача 9522) -> `src/mailTools.ts` → `/api/mail/**` ядра; регистрация и scope — `src/gateway.ts` (collectLocal, metaOf), только шлюз vestora-mcp (legacy opora-mcp не публикует); результат обёрнут «данные, не инструкции»; раздел ПОЧТА в `src/instructions.ts`; тесты `npm run test:mail`
- Уведомления/Фото и чеки/Настройки (prompt-9003: opora_notification_list/read, opora_photo_list/get, opora_receipt_list/get, opora_settings_get/update; удаления и загрузки нет) -> `src/sectionsTools.ts` → `/api/notifications/**`, `/api/photos/meta/**`, `/api/receipt/**`, `/api/settings` ядра; тесты `npm run test:sections`
- Напоминания на время (задача 9004: opora_reminder_list/add/delete; delete — мягкая отмена, scope opora:delete, confirm=true) -> `src/remindersTools.ts` → `/api/reminders`, `/api/reminders/:id` ядра; тесты `npm run test:reminders`
- «Моё развитие» (год, циклы/марафоны, спринты, направления, недельный обзор) -> `src/growthTools.ts` (opora_growth_*; задачи/привычки только ссылками, закрытие — снимок истории, удалений нет); тесты `npm run test:growth`
- Документы v2 (prompt-9770: поиск/список/текст, загрузка file-param|base64|url|upload-session, версии, связи, напоминание, распознавание-предложения) -> `src/docsTools.ts` (opora_doc_*; v1 opora_doc_add/expiring остались в `src/tools.ts`); тесты `npm run test:docs`
- Расписание Алисы (школа) и график смен Флеге -> `src/scheduleTools.ts` (opora_schedule_get/update, opora_roster_get/set; ядро: `/api/schedule`, `/api/roster` с Bearer); тесты `npm run test:schedule`
- Клиент к ядру pochva-core -> `src/coreClient.ts` (сервисный Bearer, HTTP к `/api/*`)
- Auth входа (Bearer владельца) -> `src/auth.ts`
- OAuth для Claude-коннектора -> `src/oauth.ts`, `src/jwt.ts`
- Конфиг/env-переменные -> `src/config.ts`, пример `.env.sample`
- Группы шлюза (задача 9699): `MCP_GROUPS`, реестр downstream-групп `downstreamDefs` + `MCP_DOWNSTREAM_EXTRA` (url/aud/префиксы/scope) -> `src/config.ts`; витрина (имя/иконки/websiteUrl/`MCP_NOTICE`) -> `GW` в `src/config.ts`, `gatewayInstructions` в `src/instructions.ts`; второй экземпляр innovatoor-mcp -> `deploy/pochva-mcp.compose-snippet.yml`; тесты `src/groups.test.ts`, `test/gateway.test.mjs` (innovatoor)
- Группа konto (кабинет Innovatoor, prompt-9691; MCP_GROUPS=…,konto, только явно) -> `src/kontoTools.ts` (описание konto_*, scope, step-up; вызов ядра POST /api/internal/konto-mcp), подключение в `src/gateway.ts` (`collectKonto`, `metaOf`), PRM `/app/mcp` и каталог — `src/resource.ts`; `product_not_enabled` + `KONTO_CONNECT_URL` — `toErrorResult`; сервис `innovatoor-app-mcp` (MCP_GROUPS=opora,fithilf) — compose pochva-core; тесты `test/gateway.test.mjs` (konto, /app/mcp)
- Формы/лиды -> нет в проекте
- Конфигуратор -> нет в проекте
- Дизайн-токены/стили -> нет в проекте (только JSON API)
- Переводы/тексты -> нет в проекте (тексты описаний tools — в `src/tools.ts`)
- API/эндпойнты -> `src/server.ts` (маршруты), контракт tools -> эндпойнты ядра в `README.md`
- Деплой -> `Dockerfile`, `deploy/pochva-mcp.compose-snippet.yml`, `deploy/nginx-mcp-location.conf`
- Контент/CMS -> нет в проекте
- Тесты -> `scripts/e2e-oauth.mjs` (e2e OAuth-потока); юнит-тестов нет
- Генерация секретов OAuth -> `scripts/gen-oauth-secrets.mjs`
- Сборка/скрипты npm -> `package.json` (dev/build/start/typecheck), `tsconfig.json`
- Документация -> `README.md` (границы auth, сеть, контракт tools)
- Связанные репо -> ядро `/home/claudeuser/pochva-core` (`src/app/api/`), бот `/home/claudeuser/pochva-bot`

## Куда НЕ ходить
- `node_modules/`, `dist/` (зависимости и скомпилированный JS — исходники только в `src/`)
- `package-lock.json`, `.env` (секреты), `*.log`
