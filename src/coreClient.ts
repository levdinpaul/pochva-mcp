import { CONFIG } from "./config.js";
import { fetchWithRetry } from "./retry.js";

/** Ошибка ответа ядра: сохраняем статус, код (`error` из тела) и безопасные поля для проброса в MCP-результат. */
export class CoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | undefined,
    readonly data: Record<string, unknown> | null,
  ) {
    super(message);
  }
}

export interface CoreClientOptions {
  baseUrl: string;
  /** Bearer для запроса. fresh=true — после 401 запросить новый (gateway: обойти кэш exchange). */
  token: (fresh?: boolean) => string | Promise<string>;
  /** Один повтор с fresh-токеном при 401 (одноразовый jti у приложения при кэшированном exchange). */
  retryOn401?: boolean;
}

/**
 * Единственный путь MCP к данным — HTTP к opora-core. В БД напрямую НЕ ходим:
 * вся RLS, валидация и парсинг живут в ядре. Legacy: сервисный Bearer OPORA_MCP_TOKEN.
 * Gateway: Bearer = exchanged-JWT пользователя (aud=opora), см. exchange.ts.
 */
export function createCoreClient(opts: CoreClientOptions) {
  async function once(method: string, path: string, body: unknown, fresh: boolean): Promise<Response> {
    const bearer = await opts.token(fresh);
    try {
      // 429/503 — до 4 попыток с Retry-After и экспонентой + джиттер (см. retry.ts).
      return await fetchWithRetry(() =>
        fetch(`${opts.baseUrl}${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${bearer}`,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        }),
      );
    } catch (e) {
      throw new Error(`opora-core недоступен (${method} ${path}): ${(e as Error).message}`);
    }
  }

  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    let res = await once(method, path, body, false);
    if (res.status === 401 && opts.retryOn401) {
      await res.arrayBuffer().catch(() => {});
      res = await once(method, path, body, true);
    }
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
      const code = typeof obj?.error === "string" ? obj.error : undefined;
      const msg = code ?? res.statusText;
      throw new CoreError(`opora-core ${method} ${path} → ${res.status}: ${msg}`, res.status, code, obj);
    }
    return data;
  }

  return {
    get: (path: string) => call("GET", path),
    post: (path: string, body?: unknown) => call("POST", path, body),
    put: (path: string, body?: unknown) => call("PUT", path, body),
    patch: (path: string, body?: unknown) => call("PATCH", path, body),
    del: (path: string, body?: unknown) => call("DELETE", path, body),
  };
}

export const core = createCoreClient({ baseUrl: CONFIG.coreBaseUrl, token: () => CONFIG.coreToken });

/** Отбросить null/undefined и собрать query-строку. */
export function query(params: Record<string, unknown>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : "";
}
