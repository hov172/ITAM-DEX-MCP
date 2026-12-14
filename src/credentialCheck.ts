/**
 * Checks an ITAM/DEX login before the admin page's save is accepted. It runs on the
 * SERVER, so a candidate secret only ever goes to the addresses this server is configured to use, never to
 * a default chosen by whatever computer runs the admin page. Redirects are refused, so a secret cannot be
 * forwarded to another host.
 */
const CHECK_TIMEOUT_MS = 15_000;
const DEFAULT_ITAM_URL = "https://itam.example.edu/api/v2";

export interface CheckTargets { itamUrl?: string }
export interface CheckResult { error?: string; limited?: boolean }

const THROTTLE_ATTEMPTS = 3;
const THROTTLE_BACKOFF_MS = 400;
const MAX_PROBE_BYTES = 16 * 1024 * 1024; // a check never buffers more than this; a longer answer is inconclusive

/** The status, and whether the answer was a real JSON document (a proxy's sign-in or error page is not). */
async function probe(url: string, authorization: string): Promise<{ status: number; json: boolean; body: unknown } | undefined> {
  try {
    const res = await fetch(url, { headers: { authorization, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    const isJson = /json/i.test(res.headers.get("content-type") ?? "");
    if (res.status !== 200 || !isJson) { await res.body?.cancel(); return { status: res.status, json: false, body: undefined }; }
    // Read at most MAX_PROBE_BYTES. Beyond that the answer cannot be checked, so it counts as not recognised.
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    for (;;) {
      const part = await reader?.read();
      if (!part || part.done) break;
      size += part.value.length;
      if (size > MAX_PROBE_BYTES) { await reader?.cancel(); return { status: 200, json: false, body: undefined }; }
      chunks.push(Buffer.from(part.value));
    }
    try { return { status: 200, json: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }; } catch { return { status: 200, json: false, body: undefined }; }
  } catch {
    return undefined;
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);
/** A secret is only sent in the clear to this machine (or Docker's name for it). */
const isSafeTransport = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || (u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname));
  } catch { return false; }
};

const basic = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

export async function verifyCredentials(set: Record<string, string>, targets: CheckTargets = {}): Promise<CheckResult> {
  const { ITAMDEX_TOKEN: token, ITAMDEX_USERNAME: user, ITAMDEX_PASSWORD: password } = set;
  if (token === undefined && user === undefined && password === undefined) return {};
  const authorization = token !== undefined ? `Bearer ${token}` : user !== undefined && password !== undefined ? basic(user, password) : undefined;
  if (!authorization) return { error: "An ITAM/DEX username needs its password, or use an access token. Nothing was changed." };
  const baseUrl = targets.itamUrl ?? process.env.ITAMDEX_BASE_URL ?? DEFAULT_ITAM_URL;
  if (!isSafeTransport(baseUrl)) return { error: "ITAMDEX_BASE_URL must be https:// (or localhost) before a login is sent to it. Nothing was changed." };
  const base = baseUrl.replace(/\/+$/, "");
  // ITAM answers 419 to some requests under load, even for a valid login: retry a few times before calling it inconclusive.
  let got = await probe(`${base}/report/items`, authorization);
  for (let attempt = 1; got?.status === 419 && attempt < THROTTLE_ATTEMPTS; attempt++) {
    await new Promise<void>(r => setTimeout(r, THROTTLE_BACKOFF_MS * attempt));
    got = await probe(`${base}/report/items`, authorization);
  }
  if (got === undefined) return { error: "The server could not reach ITAM/DEX to check the login. Nothing was changed." };
  const { status } = got;
  if (status === 419) return { error: "ITAM/DEX rejected this login or is throttling requests (HTTP 419, even after retries). Check the login, or try again in a moment. Nothing was changed." };
  if (status === 401) return { error: "ITAM/DEX rejected this login. Nothing was changed." };
  if (status === 404) return { error: "ITAM/DEX answered 404; check ITAMDEX_BASE_URL on the server. Nothing was changed." };
  if (status === 403) return { error: "ITAM/DEX (or a gateway in front of it) denied the report check. Use an account that can read reports; nothing was changed." };
  if (status !== 200) return { error: `ITAM/DEX answered HTTP ${status}. Nothing was changed.` };
  // Only a JSON answer counts: a proxy's sign-in page says nothing about this login.
  // GET /report/items answers a JSON list of reports. Anything else (an error object, null, a proxy's page) says nothing about this login.
  if (!got.json || !Array.isArray(got.body)) return { error: "The answer did not look like ITAM/DEX's (is a proxy in the way, or an error?). Nothing was changed." };
  return {};
}
