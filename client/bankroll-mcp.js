// Streamable HTTP for the single read-only results tool. Never follow a server
// URL or echo response text into a user-facing error.
const endpoint = "https://mcp.bankrollszn.com/mcp";
export const rowLimit = 20;
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26"];
const messages = {
  reauth: "Reconnect BankrollSZN to read results.",
  scope: "BankrollSZN did not grant access to results. Check your account permissions.",
  rate_limit: "BankrollSZN’s request limit was reached. Try again later.",
  timeout: "BankrollSZN took too long to respond. Try again.",
  network: "Could not reach BankrollSZN. Check your connection or use a results CSV.",
  tool: "BankrollSZN could not return results. Check the slate and try again.",
  protocol: "BankrollSZN returned an unexpected response. Try importing a results CSV.",
};

class ResultsError extends Error {
  constructor(code) {
    super(messages[code]);
    this.code = code;
  }
}

function failed(status, detail = "") {
  if (status === 401 || /invalid_token|token expired|unauthenticated/i.test(detail))
    return new ResultsError("reauth");
  if (status === 429 || /rate.limit|too many requests|quota|daily limit/i.test(detail))
    return new ResultsError("rate_limit");
  if (status === 403 || /insufficient.scope|permission denied|forbidden/i.test(detail))
    return new ResultsError("scope");
  return new ResultsError("tool");
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ResultsError("protocol");
  }
}

function resultFor(message, id) {
  if (message?.jsonrpc !== "2.0" || message.id !== id) throw new ResultsError("protocol");
  if (message.error) throw failed(message.error.code, JSON.stringify(message.error));
  const result = message.result;
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw new ResultsError("protocol");
  return result;
}

async function readResult(response, id, signal) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const stream = type === "text/event-stream";
  if (!response.body || (!stream && type !== "application/json"))
    throw new ResultsError("protocol");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  let pending = "";
  let size = 0;
  try {
    // Some servers leave SSE connections open. Stop on our response, ignoring
    // keepalives, notifications and progress events, even across UTF-8 chunks.
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      size += value?.byteLength ?? 0;
      if (size > 1024 * 1024) throw new ResultsError("protocol");
      pending += decoder.decode(value, { stream: !done });
      if (stream) {
        const events = pending.split(/\r\n\r\n|\n\n|\r\r/);
        pending = done ? "" : events.pop();
        for (const event of events) {
          const data = event
            .split(/\r\n|\r|\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (!data.trim()) continue;
          const message = parse(data);
          if (message?.id === id && !message.method) return resultFor(message, id);
        }
      }
      if (done) {
        if (stream) throw new ResultsError("protocol");
        return resultFor(parse(pending), id);
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}

function payload(result) {
  if (result.isError) throw failed(null, JSON.stringify(result));
  let data = result.structuredContent;
  if (data == null && Array.isArray(result.content)) {
    const text = result.content.find((part) => part?.type === "text")?.text;
    if (typeof text === "string") data = parse(text);
  }
  if (!data || typeof data !== "object") throw new ResultsError("protocol");
  if (data.error || data.success === false || data.ok === false)
    throw failed(data.code, JSON.stringify(data));
  return data;
}

export async function openResultsClient(token, { signal, fetcher = fetch } = {}) {
  if (typeof token !== "string" || !/^[A-Za-z0-9._~+/-]+=*$/.test(token))
    throw new ResultsError("reauth");
  const stop = new AbortController();
  const active = signal ? AbortSignal.any([stop.signal, signal]) : stop.signal;
  const headers = {
    Accept: "application/json, text/event-stream",
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  const options = {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  };
  let sequence = 0;

  async function post(method, params, notify = false) {
    const id = notify ? undefined : ++sequence;
    const timeout = AbortSignal.timeout(20_000);
    const requestSignal = AbortSignal.any([active, timeout]);
    try {
      requestSignal.throwIfAborted();
      const response = await fetcher(endpoint, {
        ...options,
        headers: { ...headers },
        method: "POST",
        signal: requestSignal,
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      requestSignal.throwIfAborted();
      if (response.redirected || (response.url && response.url !== endpoint))
        throw new ResultsError("protocol");
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        throw failed(response.status, response.headers.get("www-authenticate"));
      }
      if (notify) {
        response.body?.cancel().catch(() => {});
        return;
      }
      const result = await readResult(response, id, requestSignal);
      if (method === "initialize") {
        const session = response.headers.get("mcp-session-id");
        if (
          !protocols.includes(result.protocolVersion) ||
          (session !== null && !/^[!-~]+$/.test(session))
        ) {
          throw new ResultsError("protocol");
        }
        headers["MCP-Protocol-Version"] = result.protocolVersion;
        if (session) headers["Mcp-Session-Id"] = session;
        return;
      }
      return payload(result);
    } catch (error) {
      if (active.aborted) throw new DOMException("Results request canceled.", "AbortError");
      if (timeout.aborted) throw new ResultsError("timeout");
      if (error instanceof ResultsError) throw error;
      throw new ResultsError("network");
    }
  }

  async function close() {
    if (stop.signal.aborted) return;
    stop.abort();
    if (!headers["Mcp-Session-Id"]) return;
    try {
      const response = await fetcher(endpoint, {
        ...options,
        headers,
        method: "DELETE",
        signal: AbortSignal.timeout(2500),
      });
      response.body?.cancel().catch(() => {});
    } catch {
      // Session termination is optional and never invalidates an earlier result.
    }
  }

  try {
    await post("initialize", {
      protocolVersion: protocols[0],
      capabilities: {},
      clientInfo: { name: "endzone", version: "1.0" },
    });
    await post("notifications/initialized", undefined, true);
  } catch (error) {
    void close();
    throw error;
  }
  return {
    players({ date, team, slateId, position }) {
      // BankrollSZN uses LA for the Rams. LAR returns an empty player table.
      const args = {
        sport: "nfl",
        view: "players",
        date,
        team: team === "LAR" ? "LA" : team,
        limit: rowLimit,
      };
      if (position) args.position = position;
      if (slateId != null && slateId !== "") args.slate_id = String(slateId);
      return post("tools/call", { name: "dfs_results", arguments: args });
    },
    close,
  };
}
