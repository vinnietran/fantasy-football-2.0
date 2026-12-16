// Public clients registered with BankrollSZN. These IDs have no client secret.
// The authorization code is bound to a unique verifier and the same browser tab.
const issuer = "https://mcp.bankrollszn.com";
const resource = issuer + "/mcp";
const callback = "/bankrollszn/callback";
const pendingKey = "endzone:bankrollszn:pending";
const clients = new Map([
  ["http://127.0.0.1:8080", "bzc_HSoIG9VUrd9-gHnG"],
  ["http://localhost:8080", "bzc_HSoIG9VUrd9-gHnG"],
  ["https://fantasy-football-playoff-b5211.web.app", "bzc_fTCqYkecQDdKBXSt"],
  ["https://fantasy-football-playoff-b5211.firebaseapp.com", "bzc_fTCqYkecQDdKBXSt"],
]);

function clientId(origin) {
  return import.meta.env?.VITE_BANKROLL_CLIENT_ID || clients.get(origin);
}

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function beginAuthorization(context, browser = window) {
  const { origin } = browser.location;
  const client = clientId(origin);
  if (!client) throw new Error("This Endzone address is not registered with BankrollSZN.");
  const verifier = random();
  const state = random();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const params = new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: origin + callback,
    scope: "bankrollszn",
    resource,
    state,
    code_challenge: encode(new Uint8Array(digest)),
    code_challenge_method: "S256",
  });
  // The draft, pool ID and user ID stay in this tab throughout sign-in.
  browser.sessionStorage.setItem(
    pendingKey,
    JSON.stringify({ context, state, verifier, created: Date.now() }),
  );
  browser.location.assign(issuer + "/authorize?" + params);
}

// Scrub OAuth parameters before the app starts, even for failed or forged returns.
export function takeCallback(browser = window) {
  const { pathname, search, origin } = browser.location;
  if (pathname !== callback) return null;
  const params = new URLSearchParams(search);
  browser.history.replaceState(null, "", "/");
  let pending;
  try {
    pending = JSON.parse(browser.sessionStorage.getItem(pendingKey));
    browser.sessionStorage.removeItem(pendingKey);
  } catch {
    return { error: "Allow browser storage and reconnect BankrollSZN." };
  }
  if (
    !pending?.state ||
    params.getAll("state").length !== 1 ||
    pending.state !== params.get("state") ||
    (params.has("iss") && (params.getAll("iss").length !== 1 || params.get("iss") !== issuer)) ||
    !Number.isFinite(pending.created) ||
    Date.now() - pending.created > 15 * 60_000 ||
    !/^[A-Za-z0-9_-]{22}$/.test(pending.context?.poolId)
  ) {
    return { error: "This sign-in expired or could not be verified. Connect BankrollSZN again." };
  }
  const { context, verifier } = pending;
  if (params.has("error") || params.getAll("code").length !== 1 || !params.get("code")) {
    return { context, error: "BankrollSZN did not grant access. You can connect again." };
  }
  return { context, origin, verifier, code: params.get("code") };
}

// Access tokens live only in React state. No refresh token or provider
// credential is stored on disk, in Firebase or in the tournament.
export async function completeAuthorization(result, hostId, fetcher = fetch) {
  if (result.error) throw new Error(result.error);
  if (!hostId || result.context.hostId !== hostId || !clientId(result.origin))
    throw new Error("Sign in with the tournament host account and reconnect BankrollSZN.");
  try {
    const response = await fetcher(issuer + "/token", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId(result.origin),
        code: result.code,
        code_verifier: result.verifier,
        redirect_uri: result.origin + callback,
        resource,
      }),
    });
    if (!response.ok) throw new Error();
    const body = await response.json();
    const seconds = Number(body.expires_in ?? 3600);
    if (
      typeof body.access_token !== "string" ||
      !body.access_token.trim() ||
      body.token_type?.toLowerCase() !== "bearer" ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    )
      throw new Error();
    return { hostId, token: body.access_token, expires: Date.now() + seconds * 1000 };
  } catch {
    throw new Error("BankrollSZN sign-in could not finish. Please reconnect.");
  }
}
