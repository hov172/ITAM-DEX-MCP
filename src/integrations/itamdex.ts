// TeamDynamix ITAM/DEX (formerly Sassafras KeyServer / KeyAccess / K2) integration — REST v2, self-hosted.
// Every operation in the vendor spec becomes one itam_* tool (see itamdexRoutes.ts, generated
// by scripts/gen-itamdex-routes.mjs), except POST /token, which would put a bearer token in
// the model's context. Writes reuse the server's dry-run / confirm / audit gate via tiers.
//
// Auth: ITAMDEX_TOKEN (Bearer JWT) or ITAMDEX_USERNAME + ITAMDEX_PASSWORD (Basic).
// Disabled — no tools exposed — until one is set.
//
// Permission awareness (the spec does not map operations to rights, so three signals):
//   1. token scope claim, when ITAMDEX_TOKEN is a JWT carrying one  → hides tools it lacks rights for
//   2. startup/on-demand probe: read-only GETs per resource          → hides denied resources
//   3. any 403 at call time is remembered                            → tool hidden, clear error
// A write cannot be probed without side effects; without a scope claim it stays visible until the
// server refuses it.
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { RiskTier } from "../safety/tiers.js";
import { fetchWithRetry, positiveIntEnv } from "../http.js";
import { ITAM_ROUTES, type ItamRoute } from "./itamdexRoutes.js";

type Args = Record<string, unknown>;

const BASE = (process.env.ITAMDEX_BASE_URL ?? "https://itam.example.edu/api/v2").replace(/\/+$/, "");
const TOKEN = process.env.ITAMDEX_TOKEN ?? "";
const USER = process.env.ITAMDEX_USERNAME ?? "";
const PASS = process.env.ITAMDEX_PASSWORD ?? "";
const TIMEOUT_MS = positiveIntEnv("ITAMDEX_TIMEOUT_MS", 30_000);
const MAX_PAGE_SIZE = 5000; // a caller-chosen size of a billion would try to buffer the whole table
const MAX_BINARY_BYTES = 1_000_000;
export const ITAMDEX_ENABLED = Boolean(TOKEN || (USER && PASS));

const EXCLUDED = new Set(["itam_get_an_access_token"]); // POST /token — never hand tokens to the model
const PROBE_SKIP = /^\/(?:\{|sql\/query|dex\/logo)/;     // needs params, or binary
const SQL_READ = /^\s*(?:select|tables|columns|statistics|primarykeys|foreignkeys|privileges)\b/i;

const authHeader = () => TOKEN ? `Bearer ${TOKEN}` : `Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`;
const argName = (p: string) => p.replace(/-/g, "_");
const resourceOf = (r: ItamRoute) => r.path.split("/")[1] ?? "";
const isSqlRead = (r: ItamRoute) => r.path === "/sql/query" && r.method === "POST";
const isWrite = (r: ItamRoute) => !(r.method === "GET" || r.method === "HEAD" || isSqlRead(r));

// ── risk tiers ───────────────────────────────────────────────────────────────
// critical = runs code on / changes endpoints; high = deletes or DEX automation; medium = other edits.
export function tierFor(r: ItamRoute): RiskTier {
  if (r.path.startsWith("/todo") && r.method !== "DELETE") return "critical"; // queue a command on computers
  if (r.path === "/remedy" && r.method === "POST") return "critical";          // upload a remediation script
  if (r.method === "DELETE" || r.path.startsWith("/action") || r.path.startsWith("/remedy")) return "high";
  return "medium";
}

// ── required right, by the vendor's `<type>.<name>.<right>` scheme ─────────────
const TABLES = new Set(["audit", "computer", "device", "install", "journal", "location", "package", "policy",
  "product", "program", "purchase", "report", "timeset", "usage", "user"]);
const RIGHT = { GET: "view", HEAD: "view", POST: "add", PUT: "modify", PATCH: "modify", DELETE: "delete" } as const;
const SATISFIES: Record<string, string[]> = {
  view: ["view", "read", "inspect", "all"], read: ["read", "inspect", "all"], add: ["add", "create", "all"],
  modify: ["modify", "write", "all"], delete: ["delete", "all"],
};
/** null = the spec/convention doesn't tell us (dex, todo, remedy, action, map, sql). */
export function requiredRight(r: ItamRoute): { name: string; right: string } | null {
  const res = resourceOf(r);
  if (!TABLES.has(res)) return null;
  // Observed on a real instance: a `view` token can list records (ident, type) but gets 403 on
  // GET /<table>/items/{id}; reading one record's detail takes `read`.
  const right = isSqlRead(r) ? "view" : RIGHT[r.method] === "view" && r.pathParams.length ? "read" : RIGHT[r.method];
  return { name: res, right };
}

// ── granted rights from a JWT scope claim (null = unknown) ─────────────────────
function scopeRights(): Set<string> | null {
  if (!TOKEN) return null;
  try {
    const claims = JSON.parse(Buffer.from(TOKEN.split(".")[1] ?? "", "base64url").toString("utf8")) as Args;
    const raw = claims.scope ?? claims.scp ?? claims.scopes ?? claims.rights;
    const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,]+/) : [];
    // Only the vendor's `<type>.<name>.<right>` entries describe rights. Real tokens also carry a
    // `scope` of database tags (e.g. "kswbkprm1,dbasprod1") — that says nothing about rights, so
    // treat it as unknown rather than as "no rights".
    const rights = list.map(String).filter((e) => /^[^.]+\.[^.]+\.[a-z]+$/.test(e));
    return rights.length ? new Set(rights) : null;
  } catch { return null; }
}
const GRANTED = scopeRights();
function scopeAllows(r: ItamRoute): boolean {
  const need = requiredRight(r);
  if (!GRANTED || !need) return true;
  return SATISFIES[need.right].some((x) => GRANTED.has(`table.${need.name}.${x}`));
}

// ── learned denials ──────────────────────────────────────────────────────────
const deniedTools = new Map<string, string>();     // tool → reason (a 403 on the call itself)
const deniedResources = new Map<string, string>(); // resource → reason (probe 403)

// ── tools ────────────────────────────────────────────────────────────────────
const LIST_SCHEMA: Record<string, object> = {
  query: { type: "string", description: "Optional filter expression (ITAM/DEX `query` parameter)." },
  filter: { type: "string", description: "Optional filter expression (ITAM/DEX `filter` parameter)." },
  fields: { type: "string", description: "Comma-separated fields to return." },
  page: { type: "number", description: "Page number." },
  offset: { type: "number", description: "Offset of the first record." },
  size: { type: "number", description: "Records per page." },
};

function buildTool(r: ItamRoute): Tool {
  const write = isWrite(r);
  const props: Record<string, object> = {};
  for (const p of r.pathParams) props[argName(p)] = { type: "string" };
  for (const p of r.listParams) props[p] = LIST_SCHEMA[p];
  if (r.body) {
    props.body = { description: `Request body (${r.body.types.join(" | ")})${r.body.schema ? `, schema "${r.body.schema}" in the ITAM/DEX spec` : ""}. Object/array → JSON; string → sent as-is.` };
    props.body_base64 = { type: "string", description: "Base64 body for binary uploads (zip, octet-stream); overrides `body`." };
    props.content_type = { type: "string", description: `Content-Type. Default ${r.body.types[0]}.` };
  }
  const required = [...r.pathParams.map(argName), ...(r.body && r.method !== "DELETE" ? ["body"] : [])]
    .filter((n) => !(n === "body" && r.body?.types.some((t) => /zip|octet/.test(t))));
  const what = `${r.summary} (${r.method} ${r.path}) on TeamDynamix ITAM/DEX`;
  return {
    name: r.name,
    description: write ? `WRITE — ${what}.` : `${what}. Read-only.`,
    inputSchema: { type: "object", ...(required.length ? { required } : {}), properties: props },
  };
}

const ROUTES = ITAM_ROUTES.filter((r) => !EXCLUDED.has(r.name));
const BY_NAME = new Map(ROUTES.map((r) => [r.name, r]));
const CHECK_TOOL: Tool = {
  name: "itam_check_permissions",
  description: "Probe what the configured TeamDynamix ITAM/DEX credential may do: read access per resource (read-only GETs), rights in the token's scope claim if any, and which itam_* tools are hidden as a result. Write access cannot be probed without side effects.",
  inputSchema: { type: "object", properties: {} },
};

export const ITAMDEX_TOOLS: Tool[] = ITAMDEX_ENABLED ? [...ROUTES.map(buildTool), CHECK_TOOL] : [];
export const ITAMDEX_WRITE_TIERS: Record<string, RiskTier> = ITAMDEX_ENABLED
  ? Object.fromEntries(ROUTES.filter(isWrite).map((r) => [r.name, tierFor(r)])) : {};

// ── visibility ───────────────────────────────────────────────────────────────
export function itamToolVisible(name: string): boolean {
  const r = BY_NAME.get(name);
  if (!r) return true; // not an ITAM/DEX tool
  if (deniedTools.has(name) || !scopeAllows(r)) return false;
  return !(r.method === "GET" || r.method === "HEAD") ? true : !deniedResources.has(resourceOf(r));
}

// ── HTTP ─────────────────────────────────────────────────────────────────────
class ItamDenied extends Error {}

async function send(r: ItamRoute, url: string, init: RequestInit): Promise<Response> {
  // Idempotent verbs may retry on 429/5xx; POST/PATCH get a single attempt so a retry can't double-apply.
  if (["GET", "HEAD", "PUT", "DELETE"].includes(r.method)) return fetchWithRetry("ITAM/DEX", url, init);
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

function pathSegment(v: unknown, name: string, relaxed: boolean): string {
  const ok = relaxed ? /^[\w.@:/-]+$/.test(String(v)) && !String(v).includes("..") : /^[\w.@:-]+$/.test(String(v));
  if (typeof v !== "string" || !ok || /^\.+$/.test(v)) throw new Error(`${name} must be a simple identifier`);
  return relaxed ? v.split("/").map(encodeURIComponent).join("/") : encodeURIComponent(v);
}

function assertSafeSql(stmt: unknown): string {
  if (typeof stmt !== "string" || !SQL_READ.test(stmt) || /;\s*\S/.test(stmt))
    throw new Error("ITAM/DEX SQL is limited to a single read-only statement (SELECT, or a catalog call: TABLES, COLUMNS, STATISTICS, PRIMARYKEYS, FOREIGNKEYS, PRIVILEGES).");
  return stmt;
}

function buildRequest(r: ItamRoute, a: Args): { url: string; init: RequestInit } {
  let path = r.path.replace(/\{([^}]+)\}/g, (_, p: string) =>
    p === "sql" ? encodeURIComponent(assertSafeSql(a.sql)) : pathSegment(a[argName(p)], argName(p), p === "container-path"));
  const qs = new URLSearchParams();
  for (const p of r.listParams) {
    if (a[p] == null || a[p] === "") continue;
    qs.set(p, p === "size" && Number.isFinite(Number(a[p])) ? String(Math.min(Math.max(1, Math.floor(Number(a[p]))), MAX_PAGE_SIZE)) : String(a[p]));
  }
  if (r.path === "/sql/query" && r.method === "GET") assertSafeSql(a.query);
  if (qs.size) path += `?${qs}`;

  const headers: Record<string, string> = { Authorization: authHeader(), Accept: "application/json, */*" };
  let body: BodyInit | undefined;
  if (r.body && (a.body != null || a.body_base64 != null)) {
    // POST /sql/query counts as a read, so the statement actually sent must be the one that was checked:
    // no base64 body, and every query/sql field in an object body is validated.
    if (isSqlRead(r)) {
      if (a.body_base64 != null) throw new Error("ITAM/DEX SQL: body_base64 is not accepted; send the statement as body.");
      if (typeof a.body === "string") assertSafeSql(a.body);
      else {
        const o = (a.body ?? {}) as Args;
        if (o.query == null && o.sql == null) throw new Error("ITAM/DEX SQL: body needs a query or sql statement.");
        for (const k of ["query", "sql"]) if (o[k] != null) assertSafeSql(o[k]);
      }
    }
    // A SQL read was checked as one statement of the route's own body type; a caller-chosen type could make the server parse it differently.
    headers["Content-Type"] = isSqlRead(r) ? r.body.types[0] : String(a.content_type ?? r.body.types[0]);
    if (typeof a.body_base64 === "string") body = Buffer.from(a.body_base64, "base64");
    else if (typeof a.body === "string") body = a.body;
    else body = JSON.stringify(a.body);
  }
  return { url: `${BASE}${path}`, init: { method: r.method, headers, body } };
}

async function readResponse(res: Response): Promise<unknown> {
  if (res.status === 204) return { success: true };
  const ct = res.headers.get("content-type") ?? "";
  if (/json/.test(ct)) {
    // A PUT or PATCH that succeeded may answer JSON-typed with no body; that is a success, not a parse error.
    const text = await res.text();
    if (!text.trim()) return { success: true };
    try { return JSON.parse(text); } catch { throw new Error(`ITAM/DEX returned invalid JSON (HTTP ${res.status}): ${text.slice(0, 200)}`); }
  }
  if (/^text\/|xml|svg/.test(ct)) return { content_type: ct, text: await res.text() };
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BINARY_BYTES) return { content_type: ct, bytes: buf.length, note: "binary body too large to return" };
  return { content_type: ct, bytes: buf.length, base64: buf.toString("base64") };
}

const READ_METHODS = new Set(["GET", "HEAD"]);

// ITAM answers 419 when too many requests are in flight on one login (several people, or one tool that
// fans out). Cap the in-flight requests for the whole process so every caller shares the same budget.
const MAX_INFLIGHT = Math.max(1, Number(process.env.ITAMDEX_MAX_CONCURRENCY) || 4);
let inflight = 0;
const waiting: Array<() => void> = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (inflight >= MAX_INFLIGHT) await new Promise<void>((go) => waiting.push(go));
  else inflight++;
  try { return await fn(); }
  finally { const next = waiting.shift(); if (next) next(); else inflight--; } // hand the slot straight on
}
const RETRIES_419 = 3, RETRY_419_MS = 400;

async function call(r: ItamRoute, a: Args): Promise<unknown> {
  const reason = deniedTools.get(r.name);
  if (reason) throw new ItamDenied(`${r.name}: credential lacks permission (${reason}). Run itam_check_permissions after changing it.`);
  if (isWrite(r) && process.env.ITAM_ALLOW_WRITES !== "true")
    throw new Error("Write actions are disabled. Set ITAM_ALLOW_WRITES=true to enable. Use a credential scoped to the minimum rights first.");
  const { url, init } = buildRequest(r, a);
  let res = await limited(() => send(r, url, init));
  // ITAM answers 419 to some requests when many arrive at once. Reads are safe to repeat; writes never are.
  for (let n = 1; res.status === 419 && READ_METHODS.has(r.method) && n <= RETRIES_419; n++) {
    await res.body?.cancel().catch(() => undefined); // free the discarded response's socket
    await new Promise((ok) => setTimeout(ok, RETRY_419_MS * n + Math.random() * RETRY_419_MS));
    res = await limited(() => send(r, url, init));
  }
  if (res.status === 403) {
    const need = requiredRight(r);
    const why = need ? `needs table.${need.name}.${need.right}` : "server answered 403";
    // Only a denied collection route (no {id}) hides the whole tool; one forbidden record must not disable the tool for all.
    if (!r.path.includes("{")) deniedTools.set(r.name, why);
    throw new ItamDenied(`${r.name}: credential lacks permission (${why}).`);
  }
  if (res.status === 419)
    throw new Error("ITAM/DEX answered HTTP 419 even after retries: it is throttling this login (too many requests at once), or the login was rejected. Lower ITAMDEX_MAX_CONCURRENCY, or check ITAMDEX_USERNAME/PASSWORD or ITAMDEX_TOKEN.");
  if (res.status === 401)
    throw new Error("ITAM/DEX rejected the credentials (HTTP 401). Check ITAMDEX_USERNAME/PASSWORD or ITAMDEX_TOKEN.");
  if (!res.ok) throw new Error(`ITAM/DEX ${res.status}: ${(await res.text().catch(() => "")).slice(0, 500)}`);
  if (r.method === "HEAD") return { status: res.status, content_type: res.headers.get("content-type") };
  return readResponse(res);
}

// ── permission probe: read-only GETs, one per resource ───────────────────────
export async function probeItamPermissions(): Promise<Record<string, unknown>> {
  deniedResources.clear();
  deniedTools.clear(); // itam_check_permissions is the documented way to recover after the account's rights change
  const seen = new Set<string>();
  const read_access: Record<string, string> = {};
  for (const r of ROUTES) {
    const res = resourceOf(r);
    if (r.method !== "GET" || r.pathParams.length || PROBE_SKIP.test(r.path) || seen.has(res)) continue;
    seen.add(res);
    try {
      const a: Args = r.listParams.includes("size") ? { size: 1 } : {};
      const { url, init } = buildRequest(r, a);
      const resp = await limited(() => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })); // same in-flight cap as every other call
      await resp.arrayBuffer().catch(() => undefined);
      if (resp.status === 403) { deniedResources.set(res, `${r.path} → 403`); read_access[res] = "denied"; }
      else read_access[res] = resp.ok ? "allowed" : `unverified (HTTP ${resp.status})`;
    } catch (e) { read_access[res] = `unverified (${e instanceof Error ? e.message : "error"})`; }
  }
  const hidden = ROUTES.filter((r) => !itamToolVisible(r.name)).map((r) => r.name);
  return {
    base_url: BASE, auth: TOKEN ? "bearer token" : "basic",
    token_scope: GRANTED ? [...GRANTED] : "not available (no scope claim) — rights inferred from probes only",
    read_access,
    writes: { enabled: process.env.ITAM_ALLOW_WRITES === "true", note: "Write rights cannot be probed without side effects; they are verified by the server on first use and remembered if refused." },
    hidden_tools: hidden,
  };
}

export const itamHandler = (name: string): ((a: Args) => Promise<unknown>) | undefined => {
  if (!ITAMDEX_ENABLED) return undefined;
  if (name === CHECK_TOOL.name) return () => probeItamPermissions();
  const r = BY_NAME.get(name);
  return r ? (a) => call(r, a) : undefined;
};

/** Dry-run preview for the write gate. */
export function itamPlan(name: string, a: Args): Record<string, unknown> | undefined {
  const r = BY_NAME.get(name);
  if (!r || !ITAMDEX_ENABLED) return undefined;
  const { url } = buildRequest(r, a);
  return { request: { method: r.method, url }, required_right: requiredRight(r) };
}
