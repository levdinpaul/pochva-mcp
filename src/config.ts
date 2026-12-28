// Конфиг из окружения. Секреты только из .env (chmod 600), никогда в репозиторий.
// MCP_MODE=legacy (по умолчанию): прежний однопользовательский сервер с собственным OAuth.
// MCP_MODE=gateway: resource server Vestora ID (единый MCP vestoralife.de/mcp).
export type McpMode = "legacy" | "gateway";
const rawMode = (process.env.MCP_MODE ?? "legacy").trim().toLowerCase();
if (rawMode !== "legacy" && rawMode !== "gateway") throw new Error(`MCP_MODE: ожидается legacy|gateway, получено «${rawMode}»`);
export const MODE: McpMode = rawMode;

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} не задан (см. .env.sample)`);
  return v;
}
/** Обязательна только в legacy: в gateway-режиме старые секреты не нужны (и не читаются). */
function reqLegacy(name: string): string {
  return MODE === "legacy" ? req(name) : "";
}
/** Обязательна только в gateway. */
function reqGateway(name: string): string {
  return MODE === "gateway" ? req(name) : "";
}
const trimSlash = (u: string): string => u.replace(/\/+$/, "");

/** Основной issuer первым, затем уникальные непустые из списка через запятую (без завершающего /). */
export function issuerList(primary: string, raw: string | undefined): string[] {
  const extra = (raw ?? "").split(",").map((s) => trimSlash(s.trim())).filter(Boolean);
  return [...new Set([primary, ...extra])];
}

function num(name: string, def: number): number {
  const v = process.env[name];
  if (!v) return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export const CONFIG = {
  port: num("PORT", 8788),
  // Вход: Bearer владельца — им клиент (телефон/Claude, curl/скрипты) аутентифицируется на /mcp.
  inboundToken: reqLegacy("OPORA_MCP_INBOUND_TOKEN"),
  // Выход: сервисный токен к opora-core. Другой рубеж — компрометация одного не даёт второго.
  coreBaseUrl: (process.env.OPORA_CORE_URL ?? "http://opora-core:3000").replace(/\/+$/, ""),
  coreToken: reqLegacy("OPORA_MCP_TOKEN"),

  // ── ТРЕТИЙ рубеж: OAuth 2.0 для коннектора Claude (диалог claude.ai не умеет headers) ──
  // Независим от Bearer владельца и от сервисного токена: свой ключ, свой отзыв.
  oauth: {
    // issuer = хост, по которому Claude находит /.well-known/oauth-authorization-server.
    issuer: (process.env.OPORA_MCP_OAUTH_ISSUER ?? "https://d.pavellevdin.ru").replace(/\/+$/, ""),
    // resource = MCP-URL РОВНО как его вводит владелец в диалоге (RFC 9728, должен совпасть байт-в-байт).
    resource: process.env.OPORA_MCP_OAUTH_RESOURCE ?? "https://d.pavellevdin.ru/mcp",
    // Пред-регистрированный клиент (владелец вписывает в Advanced settings). DCR не нужен.
    clientId: reqLegacy("OPORA_MCP_OAUTH_CLIENT_ID"),
    clientSecret: reqLegacy("OPORA_MCP_OAUTH_CLIENT_SECRET"),
    // Ключ подписи access/refresh (HS256). Ротация ключа = отзыв всех токенов.
    signingKey: reqLegacy("OPORA_MCP_OAUTH_SIGNING_KEY"),
    // scrypt-хеш кодовой фразы владельца (гейт на экране согласия). Формат: scrypt$N$r$p$saltB64url$hashB64url.
    passwordHash: reqLegacy("OPORA_MCP_OAUTH_PASSWORD_HASH"),
    // Единственный субъект. Жёстко зашит в токен — сервер однопользовательский.
    ownerSub: process.env.OPORA_MCP_OWNER_SUB ?? "levdin.pavel@yandex.ru",
    // Поколение токенов. Bump в .env + recreate = мгновенный отзыв всех выданных токенов.
    tokenGen: num("OPORA_MCP_OAUTH_TOKEN_GEN", 1),
    accessTtlSec: num("OPORA_MCP_OAUTH_ACCESS_TTL", 3600), // 1 час; Claude рефрешит по 401.
    refreshTtlSec: num("OPORA_MCP_OAUTH_REFRESH_TTL", 7_776_000), // 90 дней.
    // Куда разрешено редиректить код. Строгий allowlist — иначе код утечёт чужому сайту.
    redirectAllowlist: [
      "https://claude.ai/api/mcp/auth_callback", // hosted: web / Desktop / Cowork
      "https://claude.ai/oauth/callback", // Claude.ai mobile OAuth
      "https://claude.com/api/mcp/auth_callback", // на случай смены домена
      "https://chatgpt.com/connector_platform_oauth_redirect", // ChatGPT (RFC 9207 iss) — фиксированный
      "https://platform.openai.com/apps-manage/oauth", // ChatGPT: проверка/отправка приложения
    ],
  },
} as const;

/**
 * Downstream-группа шлюза: приложение, куда проксируются tools/list и tools/call (JSON-RPC, Bearer exchanged-JWT).
 * Список расширяемый: встроенные fithilf/lingua + MCP_DOWNSTREAM_EXTRA (JSON-массив таких объектов).
 */
export interface DownstreamGroupDef {
  /** Имя группы в MCP_GROUPS (fithilf, lingua, bridge…). */
  name: string;
  /** URL JSON-RPC приложения внутри docker-сети. */
  url: string;
  /** Заголовок Host (приложение маршрутизирует по нему); пусто — не задавать. */
  host?: string;
  /** audience token exchange (= GW_AUDIENCES ядра). */
  aud: string;
  /** Префиксы имён инструментов группы (fithilf_, или bridge_/project_/claude_). */
  toolPrefixes: string[];
  /** Префикс scope группы в токене пользователя (fit:, lingua:, bridge:). */
  scopePrefix: string;
  /** Scope группы с префиксом — добавляются в каталог шлюза (встроенные уже в SCOPE_CATALOG). */
  scopes?: string[];
  /** connect_url по умолчанию для account_not_linked / product_not_enabled. */
  connectUrl?: string;
  /** Инструменты группы с подтверждением человеком (step-up). */
  stepUpTools?: string[];
}

/** Встроенные downstream-группы (прежнее поведение) + дополнительные из JSON. Повтор имени — дополнительная заменяет встроенную. */
export function downstreamDefs(env: NodeJS.ProcessEnv = process.env): DownstreamGroupDef[] {
  const builtin: DownstreamGroupDef[] = [
    {
      name: "fithilf",
      url: env.FITHILF_GW_URL ?? "http://fithilf-web:80/mcp/gw",
      host: env.FITHILF_GW_HOST ?? "fit.vestoralife.de",
      aud: "fithilf",
      toolPrefixes: ["fithilf_"],
      scopePrefix: "fit:",
      connectUrl: env.FITHILF_CONNECT_URL ?? "https://fit.vestoralife.de/auth/vestora",
    },
    {
      name: "lingua",
      url: env.LINGUA_GW_URL ?? "http://opora-lingua:3000/api/internal/mcp",
      aud: "lingua",
      toolPrefixes: ["lingua_"],
      scopePrefix: "lingua:",
      connectUrl: env.LINGUA_CONNECT_URL ?? "https://lingua.vestoralife.de/auth/vestora/login",
      stepUpTools: ["lingua_word_delete"],
    },
  ];
  const raw = (env.MCP_DOWNSTREAM_EXTRA ?? "").trim();
  if (!raw) return builtin;
  let extra: unknown;
  try {
    extra = JSON.parse(raw);
  } catch {
    throw new Error("MCP_DOWNSTREAM_EXTRA: ожидается JSON-массив групп");
  }
  if (!Array.isArray(extra)) throw new Error("MCP_DOWNSTREAM_EXTRA: ожидается JSON-массив групп");
  const out = new Map(builtin.map((d) => [d.name, d]));
  for (const e of extra as Record<string, unknown>[]) {
    const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);
    const d: DownstreamGroupDef = {
      name: String(e?.name ?? ""),
      url: String(e?.url ?? ""),
      host: typeof e?.host === "string" ? e.host : undefined,
      aud: String(e?.aud ?? ""),
      toolPrefixes: strs(e?.toolPrefixes),
      scopePrefix: String(e?.scopePrefix ?? ""),
      scopes: strs(e?.scopes),
      connectUrl: typeof e?.connectUrl === "string" ? e.connectUrl : undefined,
      stepUpTools: strs(e?.stepUpTools),
    };
    if (!/^[a-z][a-z0-9_-]*$/.test(d.name) || d.name === "opora" || d.name === "konto" || !/^https?:\/\//.test(d.url) || !d.aud || d.toolPrefixes.length === 0 || !d.scopePrefix.endsWith(":")) {
      throw new Error(`MCP_DOWNSTREAM_EXTRA: неполная группа «${d.name}» (нужны name, url, aud, toolPrefixes, scopePrefix с «:»)`);
    }
    if (d.toolPrefixes.some((p) => p === "opora_")) throw new Error(`MCP_DOWNSTREAM_EXTRA: префикс opora_ занят локальной группой`);
    out.set(d.name, d);
  }
  return [...out.values()];
}

/**
 * MCP_GROUPS (через запятую): включённые группы. Пусто — opora + все downstream (прежнее поведение). Неизвестная → ошибка старта.
 * `known` — допустимые имена; `defaults` — что включено при пустом MCP_GROUPS (по умолчанию = known). Локальная группа konto
 * (кабинет Innovatoor, задача 9691) в умолчания НЕ входит: только явным MCP_GROUPS=…,konto.
 */
export function parseGroups(raw: string | undefined, known: readonly string[], defaults: readonly string[] = known): string[] {
  const list = [...new Set((raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))];
  if (list.length === 0) return [...defaults];
  const bad = list.filter((g) => !known.includes(g));
  if (bad.length) throw new Error(`MCP_GROUPS: неизвестные группы ${bad.join(", ")} (известны: ${known.join(", ")})`);
  return list;
}

const DOWNSTREAM_ALL = downstreamDefs();
/** Локальные группы шлюза (инструменты внутри самого шлюза, без downstream): opora, konto (только явно). */
export const LOCAL_GROUPS = ["opora", "konto"] as const;
const GROUPS = parseGroups(process.env.MCP_GROUPS, [...LOCAL_GROUPS, ...DOWNSTREAM_ALL.map((d) => d.name)], ["opora", ...DOWNSTREAM_ALL.map((d) => d.name)]);

/** Иконки сервера: MCP_ICONS — URL через запятую (размер берётся из имени «…-512.png»); по умолчанию иконки Опоры. */
function icons(raw: string | undefined): Array<{ src: string; mimeType: string; sizes: string[] }> {
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const src = list.length ? list : ["https://opora.vestoralife.de/icon-512.png", "https://opora.vestoralife.de/icon-192.png"];
  return src.map((u) => {
    const m = /(\d{2,4})(?:x\d{2,4})?\.(png|svg|webp|jpe?g)$/i.exec(u);
    const ext = (/\.(\w+)$/.exec(u)?.[1] ?? "png").toLowerCase();
    const mimeType = ext === "svg" ? "image/svg+xml" : ext === "webp" ? "image/webp" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/png";
    return { src: u, mimeType, sizes: m ? [`${m[1]}x${m[1]}`] : ["any"] };
  });
}

/** Конфиг gateway-режима (читается всегда, но обязательные секреты проверяются только при MODE=gateway). */
export const GW = {
  // Включённые группы (opora — локальные инструменты, остальные — downstream) и downstream-группы среди них.
  groups: GROUPS as readonly string[],
  downstream: DOWNSTREAM_ALL.filter((d) => GROUPS.includes(d.name)) as readonly DownstreamGroupDef[],
  // Витрина сервера (initialize.serverInfo, PRM resource_name).
  serverName: process.env.MCP_SERVER_NAME ?? "vestora-mcp",
  serverTitle: process.env.MCP_SERVER_TITLE ?? "Vestora",
  websiteUrl: process.env.MCP_WEBSITE_URL ?? "https://vestoralife.de",
  icons: icons(process.env.MCP_ICONS),
  resourceName: process.env.MCP_RESOURCE_NAME ?? "Vestora MCP",
  // Доп. абзац в начале instructions (например, «Опора и FitHilf переехали…»); пусто — нет.
  notice: (process.env.MCP_NOTICE ?? "").trim(),
  // Перенос шаг 8 фаза 2 (задача 1006): куда переехали выключенные группы opora/fithilf. Задан — вызов opora_*/fithilf_*
  // при выключенной группе → ошибка `moved` со ссылкой (а не unknown_tool). Пусто — прежнее поведение.
  movedUrl: (process.env.MCP_MOVED_URL ?? "").trim(),
  // Издатель и ресурс access-токенов Vestora ID (claims iss / aud).
  issuer: trimSlash(process.env.VESTORA_ISSUER ?? "https://vestoralife.de"),
  // Все допустимые iss access-токенов: основной + VESTORA_ID_ISSUERS (через запятую; перенос на innovatoor.de).
  // Пусто/не задано — только основной (прежнее поведение). Основной в PRM и discovery не меняется.
  issuers: issuerList(trimSlash(process.env.VESTORA_ISSUER ?? "https://vestoralife.de"), process.env.VESTORA_ID_ISSUERS),
  resource: process.env.VESTORA_MCP_RESOURCE ?? "https://vestoralife.de/mcp",
  // Тот же MCP на втором домене (2721, conanta.de): его issuer = origin этого адреса. Пусто — только основной.
  mirrorResource: (process.env.VESTORA_MCP_MIRROR_RESOURCE ?? "").trim(),
  // JWKS ядра (внутри docker-сети) и endpoint token exchange.
  jwksUrl: process.env.VESTORA_JWKS_URL ?? "http://opora-core:3000/oidc/jwks",
  tokenUrl: process.env.VESTORA_TOKEN_URL ?? "http://opora-core:3000/oidc/token",
  // Публичный URL PRM (RFC 9728) для WWW-Authenticate; по умолчанию origin ресурса + /.well-known/oauth-protected-resource.
  prmUrl: process.env.VESTORA_PRM_URL ?? "",
  // Служебный клиент шлюза (oidc_clients.gateway=true). Без секрета обмен невозможен.
  clientId: reqGateway("VESTORA_GW_CLIENT_ID"),
  clientSecret: reqGateway("VESTORA_GW_CLIENT_SECRET"),
  // Приложения (url/host/connect_url downstream-групп) — в GW.downstream (downstreamDefs).
  // connect_url Опоры по умолчанию для account_not_linked / product_not_enabled.
  oporaConnectUrl: process.env.OPORA_CONNECT_URL ?? "https://vestoralife.de/konto/products",
  // connect_url для product_not_enabled (MCP_REQUIRE_ENTITLEMENT в ядре): кабинет пользователя; по умолчанию как у Опоры.
  kontoConnectUrl: process.env.KONTO_CONNECT_URL ?? process.env.OPORA_CONNECT_URL ?? "https://vestoralife.de/konto/products",
  // Кэши: результат token exchange (сек, 0 = выключен) и tools/list приложений (сек).
  exchangeCacheSec: num("VESTORA_EXCHANGE_CACHE_SEC", 45),
  toolsCacheSec: num("VESTORA_TOOLS_CACHE_SEC", 600),
  // Лимиты на gid: tools/call и служебные запросы в минуту.
  rateCall: num("MCP_RATE_CALL_PER_MIN", 240),
  rateService: num("MCP_RATE_SERVICE_PER_MIN", 1200),
} as const;
