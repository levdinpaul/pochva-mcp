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

/** Конфиг gateway-режима (читается всегда, но обязательные секреты проверяются только при MODE=gateway). */
export const GW = {
  // Издатель и ресурс access-токенов Vestora ID (claims iss / aud).
  issuer: trimSlash(process.env.VESTORA_ISSUER ?? "https://vestoralife.de"),
  // Все допустимые iss access-токенов: основной + VESTORA_ID_ISSUERS (через запятую; перенос на innovatoor.de).
  // Пусто/не задано — только основной (прежнее поведение). Основной в PRM и discovery не меняется.
  issuers: issuerList(trimSlash(process.env.VESTORA_ISSUER ?? "https://vestoralife.de"), process.env.VESTORA_ID_ISSUERS),
  resource: process.env.VESTORA_MCP_RESOURCE ?? "https://vestoralife.de/mcp",
  // JWKS ядра (внутри docker-сети) и endpoint token exchange.
  jwksUrl: process.env.VESTORA_JWKS_URL ?? "http://opora-core:3000/oidc/jwks",
  tokenUrl: process.env.VESTORA_TOKEN_URL ?? "http://opora-core:3000/oidc/token",
  // Публичный URL PRM (RFC 9728) для WWW-Authenticate; по умолчанию origin ресурса + /.well-known/oauth-protected-resource.
  prmUrl: process.env.VESTORA_PRM_URL ?? "",
  // Служебный клиент шлюза (oidc_clients.gateway=true). Без секрета обмен невозможен.
  clientId: reqGateway("VESTORA_GW_CLIENT_ID"),
  clientSecret: reqGateway("VESTORA_GW_CLIENT_SECRET"),
  // Приложения.
  fithilfUrl: process.env.FITHILF_GW_URL ?? "http://fithilf-web:80/mcp/gw",
  fithilfHost: process.env.FITHILF_GW_HOST ?? "fit.vestoralife.de",
  linguaUrl: process.env.LINGUA_GW_URL ?? "http://opora-lingua:3000/api/internal/mcp",
  // connect_url по умолчанию для account_not_linked / product_not_enabled.
  fithilfConnectUrl: process.env.FITHILF_CONNECT_URL ?? "https://fit.vestoralife.de/auth/vestora",
  linguaConnectUrl: process.env.LINGUA_CONNECT_URL ?? "https://lingua.vestoralife.de/auth/vestora/login",
  oporaConnectUrl: process.env.OPORA_CONNECT_URL ?? "https://vestoralife.de/konto/products",
  // Кэши: результат token exchange (сек, 0 = выключен) и tools/list приложений (сек).
  exchangeCacheSec: num("VESTORA_EXCHANGE_CACHE_SEC", 45),
  toolsCacheSec: num("VESTORA_TOOLS_CACHE_SEC", 600),
  // Лимиты на gid: tools/call и служебные запросы в минуту.
  rateCall: num("MCP_RATE_CALL_PER_MIN", 240),
  rateService: num("MCP_RATE_SERVICE_PER_MIN", 1200),
} as const;
