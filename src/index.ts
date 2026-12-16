#!/usr/bin/env node
// ITAM MCP server: TeamDynamix ITAM/DEX only. Every ITAM/DEX operation is a tool; writes are off
// until ITAM_ALLOW_WRITES=true and then go through dry run, confirm token and audit log.

// First: values saved from the admin page must be in the environment before the ITAM client below reads it.
import { appliedRevision, credentialsFile, credentialsUnreadable, credentialStoreEnabled } from "./credentialPreload.js";
import { verifyCredentials } from "./credentialCheck.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AccountStore, ACCOUNTS_FILE_NAME, adoptLegacyTokens } from "./accountStore.js";
import { CredentialStore } from "./credentialStore.js";
import { startHttpServer, parseTokens, limitFromEnv, DEFAULT_RATE_LIMIT_PER_MIN, DEFAULT_AUTH_FAIL_PER_MIN } from "./httpTransport.js";
import { confineToReports, describeOutput, pruneReports, retentionFromEnv, reportsRoot } from "./reportFiles.js";
import { codeReportFolder, hideFilesEnabled, linksAllowed } from "./safety/codeReportFiles.js";
import { ITAM_CROSS_TOOLS, itamCrossHandler } from "./integrations/itamCross.js";
import { ITAM_AUDIT_TOOLS, ITAM_AUDIT_WRITE_TIERS, itamAuditHandler } from "./integrations/itamAudit.js";
import { ITAMDEX_ENABLED, ITAMDEX_TOOLS, ITAMDEX_WRITE_TIERS, itamHandler, itamPlan, itamToolVisible, probeItamPermissions } from "./integrations/itamdex.js";
import { HttpError, positiveIntEnv } from "./http.js";
import { WRITE_TIERS, CONFIRM_TIERS, type RiskTier } from "./safety/tiers.js";
import { canonicalArgsHash, issueToken, redeemToken } from "./safety/confirm.js";
import { redactArgs, writeAuditEntry, type AuditEntry } from "./safety/audit.js";
import { listAllPages } from "./integrations/itamCross.js";
import { hideUsernamesEnabled, sharedHider } from "./safety/hideUsernames.js";

type Args = Record<string, unknown>;

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKG_VERSION: string = (() => {
  try { return (JSON.parse(readFileSync(resolve(PKG_ROOT, "package.json"), "utf8")) as { version?: string }).version ?? "0.0.0"; }
  catch { return "0.0.0"; }
})();

const ALLOW_WRITES = process.env.ITAM_ALLOW_WRITES === "true";
const confirmModeOn = (): boolean => (process.env.ITAM_CONFIRM_MODE ?? "on") !== "off";
const MAX_CONFIRM_TTL_SECONDS = 600;
const confirmTtlMs = (): number => {
  const n = Number(process.env.ITAM_CONFIRM_TTL_SECONDS ?? 120);
  return Math.min(Number.isFinite(n) && n > 0 ? n : 120, MAX_CONFIRM_TTL_SECONDS) * 1000;
};
const resolveReportPath = (p: string): string =>
  p.startsWith("/") ? p : p === "reports" || p.startsWith("reports/") ? resolve(reportsRoot(), p.slice("reports/".length)) : resolve(PKG_ROOT, p);
const auditDir = (): string => resolveReportPath(process.env.MCP_WRITE_AUDIT_DIR ?? "audit_log");
// Remote (HTTP) callers are read-only unless the operator sets MCP_HTTP_ALLOW_WRITES=true as well.
const remoteWritesAllowed = (): boolean => process.env.MCP_HTTP_ALLOW_WRITES === "true";

// ─── Tools ────────────────────────────────────────────────────────────────────
// The cross-system tools that compare ITAM with SimpleMDM are left out: they need a SimpleMDM key.
const NEEDS_SIMPLEMDM = new Set(["get_itam_mdm_drift", "itam_stale_cleanup_plan", "generate_itam_drift_report"]);
export const TOOLS: Tool[] = [...ITAMDEX_TOOLS, ...ITAM_CROSS_TOOLS, ...ITAM_AUDIT_TOOLS].filter((t) => !NEEDS_SIMPLEMDM.has(t.name));

const noMdm = async (): Promise<never> => { throw new Error("SimpleMDM is not part of this server."); };
const crossDeps = { getMdmDevices: noMdm, resolveOutDir: resolveReportPath };
const handlerFor = (name: string) => (NEEDS_SIMPLEMDM.has(name) ? undefined : itamHandler(name) ?? itamCrossHandler(crossDeps)(name) ?? itamAuditHandler(crossDeps)(name));

export async function handleTool(name: string, args: Args): Promise<unknown> {
  const h = handlerFor(name);
  if (!h) throw new Error(`Unknown tool: ${name}`);
  return h(args);
}

for (const [n, t] of Object.entries({ ...ITAMDEX_WRITE_TIERS, ...ITAM_AUDIT_WRITE_TIERS })) WRITE_TIERS[n] = t;
const WRITE_TOOLS = new Set(Object.keys(WRITE_TIERS));
const DESTRUCTIVE = new Set(Object.entries(WRITE_TIERS).filter(([, t]) => t === "critical").map(([n]) => n));
// These create report files on the server but change nothing in ITAM.
const FILE_WRITERS = new Set(["export_itam_report", "generate_itam_audit_report"]);
const titleCase = (name: string): string => name.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

for (const t of TOOLS) {
  const isWrite = WRITE_TOOLS.has(t.name);
  t.annotations = {
    title: titleCase(t.name),
    readOnlyHint: !isWrite && !FILE_WRITERS.has(t.name),
    destructiveHint: DESTRUCTIVE.has(t.name),
    idempotentHint: !isWrite,
    openWorldHint: true,
  };
  if (isWrite) {
    t.description = `${t.description} [risk tier: ${WRITE_TIERS[t.name]}]`;
    const props = (t.inputSchema as { properties?: Record<string, unknown> }).properties ??= {};
    props.dry_run ??= { type: "boolean", description: "Preview only: return a plan of what would change without executing. Audited, never calls the ITAM write API." };
    props.confirm_token ??= { type: "string", description: "Single-use token from a prior planning call, required to execute high/critical-tier writes while confirm mode is on. Bound to these exact arguments." };
  }
}

// ─── Allow / deny lists ───────────────────────────────────────────────────────
/** Glob match where `*` is any run of characters. Two-pointer, no regex, so a hostile pattern cannot backtrack. */
function globMatch(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, mark = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === "*") { star = p++; mark = t; }
    else if (p < pattern.length && pattern[p] === text[t]) { p++; t++; }
    else if (star >= 0) { p = star + 1; t = ++mark; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === "*") p++;
  return p === pattern.length;
}

export function filterTools(tools: Tool[], allow: string | undefined, deny?: string): { tools: Tool[]; unmatched: string[] } {
  const split = (v: string | undefined): string[] => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const allowList = split(allow), denyList = split(deny);
  const hit = (list: string[], name: string): boolean => list.some((p) => globMatch(p, name));
  return {
    tools: tools.filter((t) => (allowList.length === 0 || hit(allowList, t.name)) && !hit(denyList, t.name)),
    unmatched: allowList.filter((p) => !tools.some((t) => globMatch(p, t.name))),
  };
}

const EXPOSED = filterTools(TOOLS, process.env.ITAM_TOOL_ALLOWLIST, process.env.ITAM_TOOL_DENYLIST);
const EXPOSED_NAMES = new Set(EXPOSED.tools.map((t) => t.name));
if (EXPOSED.tools.length !== TOOLS.length) {
  console.error(`[tool-allowlist] exposing ${EXPOSED.tools.length} of ${TOOLS.length} tools (ITAM_TOOL_ALLOWLIST / ITAM_TOOL_DENYLIST)` +
    (EXPOSED.unmatched.length ? `; patterns matching nothing: ${EXPOSED.unmatched.join(", ")}` : ""));
}

// ─── Argument check and write gate ────────────────────────────────────────────
const TOOL_SCHEMAS = new Map(TOOLS.map((t) => [t.name, t.inputSchema]));

export function validateArgs(toolName: string, args: Args): void {
  const schema = TOOL_SCHEMAS.get(toolName);
  if (!schema) return;
  const required = (schema as { required?: string[] }).required ?? [];
  const props = (schema as { properties?: Record<string, { type?: string | string[] }> }).properties ?? {};
  for (const r of required) if (args[r] == null || args[r] === "") throw new Error(`${toolName}: missing required argument "${r}"`);
  for (const [key, spec] of Object.entries(props)) {
    if (args[key] == null) continue;
    const expected = Array.isArray(spec.type) ? spec.type : spec.type ? [spec.type] : [];
    if (expected.length === 0) continue;
    const actual = Array.isArray(args[key]) ? "array" : typeof args[key];
    const ok = expected.some((t) => (t === "integer" ? typeof args[key] === "number" && Number.isInteger(args[key]) : t === actual));
    if (!ok) throw new Error(`${toolName}: argument "${key}" must be ${expected.join("|")}, got ${actual}`);
  }
}

function formatError(err: unknown): string {
  if (err instanceof HttpError) return `${err.upstream} ${err.status}${err.bodyExcerpt ? `: ${err.bodyExcerpt}` : ""}`;
  return err instanceof Error ? err.message : String(err);
}

const auditWrite = (partial: Omit<AuditEntry, "ts" | "event_id">): boolean =>
  writeAuditEntry(auditDir(), { ts: new Date().toISOString(), event_id: randomUUID(), ...partial });

/** For the two tools that write report files: remote callers also get names, sizes and signed download links. */
async function withFiles(name: string, result: unknown, caller: string | undefined): Promise<unknown> {
  const dir = (result as { outDir?: unknown } | null)?.outDir;
  if (!FILE_WRITERS.has(name) || typeof dir !== "string") return result;
  // MCP_HIDE_USERNAMES_FILES: code the files before anything lists, links or zips them. If it fails, nothing is listed.
  let coded: unknown;
  try { if (hideFilesEnabled()) coded = codeReportFolder(confineToReports(dir), reportsRoot(), sharedHider()); }
  catch (error) { return { ...(result as object), output_error: error instanceof Error ? error.message : String(error) }; }
  if (!caller) return coded ? { ...(result as object), usernames_coded_in_files: coded } : result;
  try { return { ...(result as object), ...(coded ? { usernames_coded_in_files: coded } : {}), ...(await describeOutput(dir, { remote: true, links: linksAllowed() })) }; }
  catch (error) { return { ...(result as object), output_error: error instanceof Error ? error.message : String(error) }; }
}

function buildWritePlan(name: string, tier: RiskTier, args: Args): Record<string, unknown> {
  const tool = TOOLS.find((t) => t.name === name);
  const { confirm_token: _t, dry_run: _d, ...cleanArgs } = args;
  return {
    tool: name,
    tier,
    args: redactArgs(cleanArgs),
    ...(itamPlan(name, cleanArgs) ?? {}),
    would_execute: (tool?.description?.split(" — ")[1] ?? tool?.description ?? name).replace(/ \[risk tier: \w+\]$/, ""),
  };
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });

async function callTool(name: string, args: Args, caller: string | undefined) {
  const a = args;
  if (!WRITE_TOOLS.has(name) || !ALLOW_WRITES) {
    return text(JSON.stringify(await withFiles(name, await handleTool(name, a), caller)));
  }
  const tier = WRITE_TIERS[name];
  const argsHash = canonicalArgsHash(name, a);
  const needsToken = confirmModeOn() && CONFIRM_TIERS.has(tier);

  if (a.dry_run === true) {
    auditWrite({ caller, tool: name, tier, phase: "dry_run", args: redactArgs(a), args_hash: argsHash, outcome: "success" });
    return text(JSON.stringify({
      write_gate: "dry_run", ...buildWritePlan(name, tier, a), executed: false,
      instructions: "This was a dry run. Re-call without dry_run to proceed" + (needsToken ? " (a confirm token will be required)." : "."),
    }));
  }

  if (needsToken) {
    const provided = typeof a.confirm_token === "string" ? a.confirm_token : null;
    if (!provided) {
      const { token, expires_at } = issueToken(name, argsHash, confirmTtlMs(), Date.now(), caller ?? "");
      if (!auditWrite({ caller, tool: name, tier, phase: "plan", args: redactArgs(a), args_hash: argsHash, token_id: token.slice(0, 8), outcome: "success" }))
        throw new Error(`The write audit log is not writable, so this ${tier}-tier write was not planned. Fix MCP_WRITE_AUDIT_DIR or its disk, then retry.`);
      return text(JSON.stringify({
        write_gate: "confirmation_required", ...buildWritePlan(name, tier, a), executed: false, confirm_token: token, expires_at,
        instructions: `This is a ${tier}-tier write and was NOT executed. Show the user what will happen and get their explicit approval, then re-call this tool with the same arguments plus confirm_token to execute. The token is single-use and bound to these exact arguments.`,
      }));
    }
    const verdict = redeemToken(provided, name, argsHash, Date.now(), caller ?? "");
    if (!verdict.ok) {
      auditWrite({ caller, tool: name, tier, phase: "blocked", args: redactArgs(a), args_hash: argsHash, token_id: provided.slice(0, 8), outcome: "blocked", error: verdict.reason });
      throw new Error(`Confirm token rejected (${verdict.reason}). Tokens are single-use, expire after ${confirmTtlMs() / 1000}s, and are bound to the exact tool and arguments they were issued for. Re-call the tool without confirm_token to get a fresh plan and token.`);
    }
  }

  const started = Date.now();
  const { confirm_token: _ct, dry_run: _dr, ...cleanArgs } = a;
  try {
    const result = await handleTool(name, cleanArgs);
    auditWrite({ caller, tool: name, tier, phase: "execute", args: redactArgs(a), args_hash: argsHash, outcome: "success", duration_ms: Date.now() - started });
    if (caller) console.error(`[http] write ${name} by "${caller}"`);
    return text(JSON.stringify(result));
  } catch (err) {
    auditWrite({ caller, tool: name, tier, phase: "execute", args: redactArgs(a), args_hash: argsHash, outcome: "error",
      http_status: err instanceof HttpError ? err.status : undefined, error: formatError(err), duration_ms: Date.now() - started });
    throw err;
  }
}

// When MCP_HIDE_USERNAMES is on, codes in the caller's arguments become real names again, and every
// result (text or JSON, errors included) is filtered before it leaves the server. See safety/hideUsernames.ts.
type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };
// Error text is free prose, so a learned name inside it is swept out too (the column and key coding does not reach it).
const ERROR_FIELDS = new Set(["error", "message", "stderr", "stdout", "output_error", "warning", "warnings"]);
const sweepAll = (v: unknown, sweep: (t: string) => string): unknown =>
  typeof v === "string" ? sweep(v) : Array.isArray(v) ? v.map((x) => sweepAll(x, sweep))
  : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, sweepAll(x, sweep)])) : v;
const sweepErrorFields = (v: unknown, sweep: (t: string) => string): unknown =>
  Array.isArray(v) ? v.map((x) => sweepErrorFields(x, sweep))
  : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) =>
    [k, ERROR_FIELDS.has(k) ? sweepAll(x, sweep) : sweepErrorFields(x, sweep)])) : v;
function filterUsernames(result: ToolResult): ToolResult {
  const hider = sharedHider();
  hider.learnFromReports(reportsRoot());
  const filtered = result.content.map((part) => {
    if (part.type !== "text") return part;
    let parsed: unknown;
    try { parsed = JSON.parse(part.text); } catch { return { ...part, text: result.isError ? hider.sweep(hider.redactText(part.text)) : hider.redactText(part.text) }; }
    const redacted = hider.redact(parsed);
    return { ...part, text: JSON.stringify(result.isError ? sweepAll(redacted, hider.sweep) : sweepErrorFields(redacted, hider.sweep)) };
  });
  return { ...result, content: filtered };
}

// ITAM/DEX's user list is learned up front, so a login is hidden in any column or alias an SQL query
// returns, and inside computer names, even before it has appeared in a known user field.
const ITAM_PEOPLE_REFRESH_MS = 6 * 60 * 60 * 1000;
const ITAM_PEOPLE_WAIT_MS = 15_000;
let itamPeople: Promise<void> | undefined;
let itamPeopleAt = 0;
export function loadItamPeople(): Promise<void> {
  if (!hideUsernamesEnabled() || !ITAMDEX_ENABLED) return Promise.resolve();
  if (itamPeople && Date.now() - itamPeopleAt < ITAM_PEOPLE_REFRESH_MS) return itamPeople;
  itamPeopleAt = Date.now();
  itamPeople = listAllPages<unknown>("itam_list_users", {}, 500, 100)
    .then(({ rows, truncated }) => {
      const added = sharedHider().learnPeople(rows);
      console.error(`[hide-usernames] learned ${added} name(s) from ${rows.length} ITAM/DEX user record(s)${truncated ? " (list cut short)" : ""}`);
    })
    .catch((e) => {
      itamPeopleAt = 0; // try again on the next call
      console.error(`[hide-usernames] could not load the ITAM/DEX user list: ${formatError(e)}`);
    });
  return itamPeople;
}

export const withHiddenUsernames = (inner: (req: any, extra: any) => Promise<ToolResult>) => async (req: any, extra: any): Promise<ToolResult> => {
  if (!hideUsernamesEnabled()) return inner(req, extra);
  // Wait for the user list (bounded), so the first results after a start are covered too.
  await Promise.race([loadItamPeople(), new Promise<void>((done) => setTimeout(done, ITAM_PEOPLE_WAIT_MS).unref())]);
  const restoredArgs = sharedHider().restore(req.params.arguments ?? {});
  // A code this server never issued (for example from before a restart) must not reach ITAM/DEX as if it were a name.
  const stray = WRITE_TOOLS.has(req.params.name) ? sharedHider().unresolved(restoredArgs) : undefined;
  if (stray) {
    return { content: [{ type: "text", text: `Error: "${stray}" is a username code this server did not issue (codes change when the server restarts without MCP_HIDE_USERNAMES_KEY). List the people again and use a code from the new result. Nothing was changed.` }], isError: true };
  }
  const restored = { ...req, params: { ...req.params, arguments: restoredArgs } };
  return filterUsernames(await inner(restored, extra));
};

// ─── Server ───────────────────────────────────────────────────────────────────
export function createServer(): Server {
  const s = new Server({ name: "itam-dex-mcp", version: PKG_VERSION }, { capabilities: { tools: {} } });

  s.setRequestHandler(ListToolsRequestSchema, async (_req, extra) => {
    const isRemote = Boolean(extra.authInfo?.clientId);
    const visible = EXPOSED.tools.filter((t) => itamToolVisible(t.name)); // hides tools this ITAM login cannot use
    return { tools: isRemote && !remoteWritesAllowed() ? visible.filter((t) => !WRITE_TOOLS.has(t.name)) : visible };
  });

  s.setRequestHandler(CallToolRequestSchema, withHiddenUsernames(async (req, extra) => {
    const { name, arguments: args = {} } = req.params;
    if (!EXPOSED_NAMES.has(name)) return text(`Tool "${name}" is not exposed by this server (ITAM_TOOL_ALLOWLIST / ITAM_TOOL_DENYLIST).`, true);
    const caller = extra.authInfo?.clientId;
    if (caller && WRITE_TOOLS.has(name) && !remoteWritesAllowed())
      return text(`Tool "${name}" is read-only for remote callers. The server operator must set MCP_HTTP_ALLOW_WRITES=true to allow writes over HTTP.`, true);
    if (caller) console.error(`[http] tool call: ${name} by "${caller}"`);
    try {
      validateArgs(name, args as Args);
      return await callTool(name, args as Args, caller);
    } catch (err) {
      return text(`Error: ${formatError(err)}`, true);
    }
  }));
  return s;
}

export const server = createServer();

const pruneNow = (): void => {
  try {
    const removed = pruneReports(retentionFromEnv());
    if (removed.length > 0) console.error(`[reports] retention removed ${removed.length} old folder(s): ${removed.join(", ")}`);
  } catch (e) { console.error(`[reports] retention skipped: ${formatError(e)}`); }
};

async function main(): Promise<void> {
  // An opted-in HTTP server with the admin token can have a login restored from the admin page, so it starts even with nothing active.
  if (!ITAMDEX_ENABLED && !credentialsUnreadable && !(credentialStoreEnabled() && process.env.MCP_ADMIN_TOKEN))
    throw new Error("Set ITAMDEX_TOKEN, or ITAMDEX_USERNAME and ITAMDEX_PASSWORD, so the server can reach ITAM/DEX.");
  if (ALLOW_WRITES && process.env.ITAM_CONFIRM_MODE === "off")
    console.error("[write-safety] ITAM_CONFIRM_MODE=off: confirm tokens are disabled; high/critical writes execute immediately.");

  let httpServer: ReturnType<typeof startHttpServer> | undefined;
  if (process.env.MCP_TRANSPORT === "http") {
    const adminToken = process.env.MCP_ADMIN_TOKEN || undefined;
    const accountsFile = process.env.MCP_ACCOUNTS_FILE ?? join(reportsRoot(), ACCOUNTS_FILE_NAME);
    const accountsFileExisted = existsSync(accountsFile);
    const accounts = new AccountStore(accountsFile);
    const envTokens = parseTokens(process.env.MCP_HTTP_TOKEN, process.env.MCP_HTTP_TOKENS, Boolean(adminToken) || accounts.list().length > 0);
    // Per-person env tokens move into the store only when the operator asks (MCP_ADOPT_TOKENS=1) and only
    // while the account file does not exist yet; after that the store is the source of truth, so revoking
    // there sticks. See adoptLegacyTokens for why a missing file alone is not enough.
    const explicitAdopt = process.env.MCP_ADOPT_TOKENS === "1";
    const { adopted, secretStillSet } = adoptLegacyTokens(accounts, accountsFileExisted, envTokens, explicitAdopt);
    if (adopted.length) console.error(`[admin] moved ${adopted.length} account(s) from MCP_HTTP_TOKENS into the account store: ${adopted.join(", ")}. Unset MCP_ADOPT_TOKENS and MCP_HTTP_TOKENS now.`);
    if (accountsFileExisted && explicitAdopt) console.error("[admin] MCP_ADOPT_TOKENS is still set. Unset it: it only matters on a start with no account file, where it would bring back everyone in MCP_HTTP_TOKENS.");
    const stored = new Set(accounts.list().map(a => a.name));
    const ignored = envTokens.filter(e => e.name !== "default" && !stored.has(e.name)).map(e => e.name);
    if (ignored.length) console.error(`[admin] MCP_HTTP_TOKENS names not in the account store are ignored: ${ignored.join(", ")}. Create them with POST /admin/accounts.`);
    if (secretStillSet) console.error("[admin] MCP_HTTP_TOKENS is still set but is no longer used. Unset it, so a replaced volume cannot bring its people back.");
    const tokens = envTokens.filter(e => e.name === "default");
    pruneNow(); // apply the retention setting whenever the app wakes
    httpServer = startHttpServer(createServer, tokens, positiveIntEnv("PORT", 8080), {
      accounts,
      adminToken,
      ...(adminToken && credentialStoreEnabled() ? { credentials: new CredentialStore(credentialsFile(), adminToken, appliedRevision), verifyCredentials: (set: Record<string, string>) => verifyCredentials(set) } : {}),
      rateLimitPerMin: limitFromEnv(process.env.MCP_HTTP_RATE_LIMIT, DEFAULT_RATE_LIMIT_PER_MIN),
      authFailPerMin: limitFromEnv(process.env.MCP_HTTP_AUTH_FAIL_LIMIT, DEFAULT_AUTH_FAIL_PER_MIN),
      // What the admin page shows, read-only. A boolean for the login: never a token or password.
      describe: () => ({
        version: PKG_VERSION,
        tools: { exposed: EXPOSED.tools.length, total: TOOLS.length, allow: process.env.ITAM_TOOL_ALLOWLIST ?? null, deny: process.env.ITAM_TOOL_DENYLIST ?? null },
        retention: retentionFromEnv(),
        writeSafety: { writes: ALLOW_WRITES, confirmMode: confirmModeOn(), auditDir: auditDir() },
        reportsDir: reportsRoot(),
        integrations: { itamdex: ITAMDEX_ENABLED },
      }),
    });
  } else {
    await server.connect(new StdioServerTransport());
  }

  if (ITAMDEX_ENABLED) {
    // Non-blocking: read-only GETs that hide ITAM tools this login cannot use.
    void probeItamPermissions()
      .then((r) => console.error(`[itamdex] permission probe: ${JSON.stringify(r.read_access)}; hidden tools: ${(r.hidden_tools as string[]).length}`))
      .catch((e) => console.error(`[itamdex] permission probe failed: ${formatError(e)}`));
    void loadItamPeople(); // when hiding usernames: learn every ITAM/DEX user before the first call needs it
  }

  const shutdown = async (signal: string) => {
    console.error(`Received ${signal}, shutting down.`);
    try { await server.close(); } catch { /* best effort */ }
    if (httpServer) {
      const srv = httpServer;
      await new Promise<void>((done) => { const t = setTimeout(done, 5000); srv.close(() => { clearTimeout(t); done(); }); srv.closeIdleConnections(); });
    }
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

if (process.env.ITAM_TEST_MODE !== "true") {
  main().catch((err) => { console.error(`Fatal: ${formatError(err)}`); process.exit(1); });
}
