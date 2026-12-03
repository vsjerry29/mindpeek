function encodeArg(val) {
  if (val === null || val === undefined) {
    return { type: "null" };
  }
  if (typeof val === "number") {
    if (Number.isInteger(val)) {
      return { type: "integer", value: String(val) };
    }
    if (Number.isFinite(val)) {
      return { type: "float", value: val };
    }
    return { type: "null" };
  }
  if (typeof val === "boolean") {
    return { type: "integer", value: val ? "1" : "0" };
  }
  return { type: "text", value: String(val) };
}

function decodeCell(cell) {
  if (!cell || cell.type === "null") return null;
  if (cell.type === "integer") return Number(cell.value);
  if (cell.type === "float") return Number(cell.value);
  return cell.value ?? null;
}

export function normalizeTursoEndpoint(url) {
  const clean = String(url || "").trim();
  if (!clean) return null;
  const httpUrl = clean.startsWith("libsql://")
    ? `https://${clean.slice("libsql://".length)}`
    : clean;
  return `${httpUrl.replace(/\/+$/, "")}/v2/pipeline`;
}

/**
 * Lightweight zero-native-dependency LibSQL HTTP client for Turso compatibility
 * across serverless (Vercel) and multi-instance runtimes.
 */
export class TursoHttpClient {
  constructor({
    url = process.env.TURSO_DATABASE_URL,
    authToken = process.env.TURSO_AUTH_TOKEN,
    fetchFn = globalThis.fetch,
    timeoutMs = 3500,
  } = {}) {
    this.endpoint = normalizeTursoEndpoint(url);
    this.authToken = String(authToken || "").trim();
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
  }

  get enabled() {
    return Boolean(this.endpoint && this.authToken && typeof this.fetchFn === "function");
  }

  async checkHealth() {
    if (!this.endpoint && !this.authToken) {
      return {
        configured: false,
        healthy: false,
        errorCode: "not_configured",
        message: "Turso remote environment variables are not configured.",
      };
    }
    if (!this.enabled) {
      return {
        configured: true,
        healthy: false,
        errorCode: "incomplete_config",
        message: "Turso URL or auth token is incomplete.",
      };
    }

    try {
      const response = await this.fetchFn(this.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: [
            { type: "execute", stmt: { sql: "SELECT 1 AS ok" } },
            { type: "close" },
          ],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response?.ok) {
        const errText = await (response?.text?.().catch(() => "") || "");
        const isAuthErr =
          response?.status === 401 ||
          response?.status === 403 ||
          /unauthorized|jwt|invalid/i.test(errText);
        return {
          configured: true,
          healthy: false,
          status: response?.status || 0,
          errorCode: isAuthErr
            ? "turso_auth_unauthorized"
            : `turso_http_${response?.status || "error"}`,
          message: isAuthErr
            ? "Turso remote auth failed (HTTP 401/403 — invalid or rotated JWT token)."
            : `Turso remote ping returned HTTP ${response?.status || "unknown"}.`,
        };
      }

      const payload = await response.json();
      const first = payload?.results?.[0];
      if (first?.type === "error") {
        return {
          configured: true,
          healthy: false,
          status: response.status,
          errorCode: "turso_query_error",
          message: String(first.error?.message || "Turso query execution error").slice(0, 140),
        };
      }

      return {
        configured: true,
        healthy: true,
        status: response.status,
        errorCode: null,
        message: "Turso remote database reachable and authenticated.",
      };
    } catch (error) {
      return {
        configured: true,
        healthy: false,
        status: 0,
        errorCode: error?.name === "TimeoutError" ? "turso_timeout" : "turso_network_error",
        message: String(error?.message || "Turso health check failed").slice(0, 140),
      };
    }
  }

  async executeBatch(statements = []) {
    if (!this.enabled || !Array.isArray(statements) || statements.length === 0) {
      return [];
    }

    const requests = statements.map((stmt) => ({
      type: "execute",
      stmt: {
        sql: stmt.sql,
        ...(Array.isArray(stmt.args) && stmt.args.length > 0
          ? { args: stmt.args.map(encodeArg) }
          : {}),
      },
    }));
    requests.push({ type: "close" });

    const response = await this.fetchFn(this.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response?.ok) {
      throw new Error(`Turso HTTP error ${response?.status || "unknown"}`);
    }

    const payload = await response.json();
    const results = payload?.results || [];
    const outputs = [];

    for (const item of results) {
      if (item?.type === "error") {
        throw new Error(item.error?.message || "Turso query execution error");
      }
      if (item?.type !== "ok" || item.response?.type !== "execute") continue;
      const res = item.response.result;
      const cols = (res?.cols || []).map((c) => c.name);
      const rows = (res?.rows || []).map((rawRow) => {
        const obj = {};
        for (let i = 0; i < cols.length; i++) {
          obj[cols[i]] = decodeCell(rawRow[i]);
        }
        return obj;
      });
      outputs.push({
        rows,
        affectedRowCount: Number(res?.affected_row_count || 0),
        lastInsertRowid:
          res?.last_insert_rowid !== null && res?.last_insert_rowid !== undefined
            ? Number(res.last_insert_rowid)
            : null,
      });
    }

    return outputs;
  }

  async execute(sql, args = []) {
    const [first] = await this.executeBatch([{ sql, args }]);
    return first || { rows: [], affectedRowCount: 0, lastInsertRowid: null };
  }
}

export function createTursoClientFromEnv(options = {}) {
  const client = new TursoHttpClient(options);
  return client.enabled ? client : null;
}
