// Read-only helper tools layered on the generated itam_* surface: named-column SQL, divisions with device
// counts, and the ITAM <-> SimpleMDM drift report. Nothing here writes to ITAM/DEX or SimpleMDM.
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { ITAMDEX_ENABLED, itamHandler } from "./itamdex.js";
import { CONFIDENTIAL, csvFrom, mdTable, writeDossier, type Col } from "./itamReportOut.js";
import { computeDrift, staleCleanupPlan, STALE_DAYS_DEFAULT, BUCKETS, type ItamMac, type MdmDevice, type DriftRow } from "../itamDrift.js";

type Args = Record<string, unknown>;
type Rows = { rows: unknown[][] };
export interface CrossDeps {
  getMdmDevices(): Promise<{ id: string | number; attributes: Record<string, unknown> }[]>;
  resolveOutDir(rel: string): string;
}

export const runSql = async (sql: string): Promise<unknown[][]> => {
  const h = itamHandler("itam_run_an_sql_query_get");
  if (!h) throw new Error("ITAM/DEX is not configured (set ITAMDEX_TOKEN or ITAMDEX_USERNAME + ITAMDEX_PASSWORD).");
  const r = (await h({ query: sql })) as Rows & { errors?: { message: string }[] };
  if (r.errors?.length) throw new Error(`ITAM/DEX SQL: ${r.errors.map((e) => e.message).join("; ")}`);
  return r.rows ?? [];
};

/**
 * Reads every page of an ITAM list call (page size `size`, moved with `offset`). Stops on a short page,
 * on a page that repeats the previous one (an endpoint that ignores `offset`), or after `maxPages`;
 * in the last two cases `truncated` is true so the caller can say the list may be incomplete.
 */
export async function listAllPages<T>(tool: string, args: Args, size = 500, maxPages = 40): Promise<{ rows: T[]; truncated: boolean }> {
  const h = itamHandler(tool);
  if (!h) throw new Error("ITAM/DEX is not configured (set ITAMDEX_TOKEN or ITAMDEX_USERNAME + ITAMDEX_PASSWORD).");
  const rows: T[] = [];
  let previous = "";
  for (let page = 0; page < maxPages; page++) {
    const batch = (await h({ ...args, size, offset: page * size })) as T[];
    if (!Array.isArray(batch)) throw new Error(`ITAM/DEX ${tool} did not return a list (is a proxy in the way, or an error?).`);
    const fingerprint = JSON.stringify(batch[0] ?? null);
    if (page > 0 && batch.length > 0 && fingerprint === previous) return { rows, truncated: true };
    rows.push(...batch);
    if (batch.length < size) return { rows, truncated: false };
    previous = fingerprint;
  }
  return { rows, truncated: true };
}

// ── named columns: the SQL endpoint returns bare arrays; label them ───────────
/** Output column labels for a SELECT list, or null for `*` / anything we can't split safely. */
export function selectColumns(sql: string): string[] | null {
  const head = /^\s*select\s+(?:distinct\s+)?/i.exec(sql);
  if (!head) return null;
  const rest = sql.slice(head[0].length);
  // The select list ends at the first FROM outside parentheses and quotes (EXTRACT(x FROM y) must not end it).
  let end = -1, d = 0, q = "";
  for (let i = 0; i < rest.length && end < 0; i++) {
    const ch = rest[i];
    if (q) { if (ch === q) q = ""; }
    else if (ch === "'" || ch === '"') q = ch;
    else if (ch === "(") d++;
    else if (ch === ")") d--;
    else if (d === 0 && /^\sfrom\b/i.test(rest.slice(i, i + 6))) end = i;
  }
  const m = end < 0 ? null : [rest, rest.slice(0, end)];
  if (!m || m[1].trim() === "*") return null;
  const parts: string[] = []; let depth = 0, quote = "", cur = "";
  for (const ch of m[1]) {
    if (quote) { if (ch === quote) quote = ""; }
    else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  // Alias after AS, or a bare alias after a closing paren / identifier (COUNT(*) n); anything else keeps the expression text.
  return parts.map((p) => (/\s+as\s+(\S+)\s*$/i.exec(p)?.[1] ?? /(?:\)|[\w"'])\s+(?!end\b)([A-Za-z_]\w*)\s*$/i.exec(p)?.[1] ?? p).trim());
}

/** ITAM stores the OS version as major<<24 | minor<<16 | patch. Exact for macOS; for Windows only major.minor is reliable (the build in the code differs from the reported one). */
export function decodeOsVersion(code: unknown): string | null {
  const v = Number(code);
  return Number.isInteger(v) && v > 0 ? `${Math.floor(v / 2 ** 24)}.${Math.floor(v / 2 ** 16) % 256}.${v % 2 ** 16}` : null;
}
// OS family / type are ids into the KSTerm* lookup tables (termID -> termValue).
const TERM_TABLES: Record<string, string> = { computerOSFamily: "KSTermOSFamily", computerOSType: "KSTermOSType" };
async function termMap(table: string): Promise<Map<number, string>> {
  return new Map((await runSql(`SELECT termID, termValue FROM ${table}`)).map((r) => [Number(r[0]), String(r[1] ?? "")]));
}

type Named = { columns: string[]; row_count: number; rows: Record<string, unknown>[]; warnings?: string[] };

/**
 * Label rows and add a readable `<column>_text` next to the raw OS codes. Caller-selected names always win
 * (a generated column is skipped if its name is taken), and a failed term lookup never discards the rows.
 */
export async function enrichOsColumns(names: string[], rows: unknown[][], loadTerms: (table: string) => Promise<Map<number, string>>): Promise<Named> {
  const taken = new Set(names);
  const added: string[] = [];
  const warnings: string[] = [];
  const claim = (col: string): string | null => { const out = `${col}_text`; if (taken.has(out)) { warnings.push(`${out} not added: the query already selects that name`); return null; } taken.add(out); added.push(out); return out; };

  const terms: { col: string; out: string; map: Map<number, string> }[] = [];
  if (rows.length) for (const col of names.filter((n) => TERM_TABLES[n])) {
    const out = claim(col); if (!out) continue;
    try { terms.push({ col, out, map: await loadTerms(TERM_TABLES[col]) }); }
    catch (e) { added.pop(); taken.delete(out); warnings.push(`${out} not added: ${TERM_TABLES[col]} lookup failed (${e instanceof Error ? e.message : String(e)})`); }
  }
  const osv = names.includes("computerOSVersion") ? claim("computerOSVersion") : null;

  const out = rows.map((r) => {
    const o: Record<string, unknown> = Object.fromEntries(r.map((v, i) => [names[i], v]));
    for (const t of terms) o[t.out] = t.map.get(Number(o[t.col])) ?? null;
    if (osv) o[osv] = decodeOsVersion(o.computerOSVersion);
    return o;
  });
  return { columns: [...names, ...added.filter((c) => terms.some((t) => t.out === c) || c === osv)], row_count: rows.length, rows: out, ...(warnings.length ? { warnings } : {}) };
}

async function namedQuery(sql: string): Promise<Named> {
  let columns = selectColumns(sql);
  if (!columns) {
    const table = /\bfrom\s+(\w+)/i.exec(sql)?.[1];
    const schema = table ? ((await itamHandler("itam_get_sql_table_schema")?.({ table_name: table })) as { ident: string }[] | undefined) : undefined;
    columns = schema?.map((c) => c.ident) ?? null;
  }
  const rows = await runSql(sql);
  const raw = columns && rows.every((r) => r.length === columns!.length) ? columns : rows[0]?.map((_, i) => `col${i + 1}`) ?? [];
  // Two columns with the same label (SELECT a.id, b.id) would overwrite each other in the row objects.
  const seen = new Map<string, number>();
  const names = raw.map((n) => { const k = (seen.get(n) ?? 0) + 1; seen.set(n, k); return k === 1 ? n : `${n}_${k}`; });
  return enrichOsColumns(names, rows, termMap);
}

// ── divisions ─────────────────────────────────────────────────────────────────
async function divisionsWithCounts() {
  const [divs, counts] = await Promise.all([
    runSql("SELECT divisionID, divisionName FROM KSComputerDivisions"),
    runSql("SELECT computerDivisionID, COUNT(*) FROM KSComputers GROUP BY computerDivisionID"),
  ]);
  const count = new Map(counts.map((r) => [Number(r[0]), Number(r[1])]));
  const rows = divs.map((r) => ({ division_id: Number(r[0]), name: String(r[1] ?? ""), device_count: count.get(Number(r[0])) ?? 0 }))
    .sort((a, b) => b.device_count - a.device_count || a.name.localeCompare(b.name));
  return { divisions: rows.length, unassigned_devices: count.get(0) ?? 0, total_devices: [...count.values()].reduce((a, b) => a + b, 0), rows };
}

// ── drift data ────────────────────────────────────────────────────────────────
const ITAM_MAC_COLS = ["computerSystemSerial", "computerName", "computerUserName", "computerDivisionID", "computerModel",
  "computerLastLogin", "computerLastAudit", "computerMACAddress", "computerAddress", "computerUUID"];

async function loadItamMacs(): Promise<ItamMac[]> {
  const rows = await runSql(`SELECT ${ITAM_MAC_COLS.join(", ")} FROM KSComputers WHERE computerManufacturer = 'Apple Inc.' OR computerManufacturer = 'Apple Computer, Inc.'`);
  // The SQL table stores OS as a numeric code; the REST list has readable text. Best effort, joined on UUID.
  const os = new Map<string, string>();
  try {
    const { rows: list, truncated } = await listAllPages<{ UUID?: string; OSVersion?: string }>("itam_list_computers", { fields: "UUID,OSVersion" }, 1000);
    for (const c of list) if (c.UUID && c.OSVersion) os.set(c.UUID, c.OSVersion);
    if (truncated) console.error("[itam] the computer list may be incomplete; some OS values will be blank");
  } catch (e) {
    // OS is optional (drift matching does not depend on it), but say why it is blank.
    console.error(`[itam] OS versions unavailable: ${e instanceof Error ? e.message : String(e)}`);
  }
  const s = (v: unknown) => (v == null ? "" : String(v));
  return rows.map((r) => ({
    serial: r[0] == null ? null : s(r[0]), name: s(r[1]), user: s(r[2]), divisionId: Number(r[3] ?? 0), model: s(r[4]),
    lastLogin: s(r[5]), lastAudit: s(r[6]), mac: s(r[7]), address: s(r[8]), os: os.get(s(r[9])) ?? "",
  }));
}

async function loadMdm(deps: CrossDeps): Promise<MdmDevice[]> {
  const s = (v: unknown) => (v == null ? "" : String(v));
  return (await deps.getMdmDevices()).map((d) => ({
    serial: s(d.attributes.serial_number), name: s(d.attributes.name), model: s(d.attributes.model ?? d.attributes.product_name),
    status: s(d.attributes.status), lastSeen: s(d.attributes.last_seen_at),
  }));
}

async function drift(deps: CrossDeps) {
  const [itam, mdm, divs] = await Promise.all([loadItamMacs(), loadMdm(deps), divisionsWithCounts().catch(() => null)]);
  const names = new Map((divs?.rows ?? []).map((d) => [d.division_id, d.name]));
  const result = computeDrift(itam, mdm, new Date());
  const withDivision = result.itam_only.map((r) => ({ ...r, division: names.get(r.divisionId) ?? "(none)" }));
  return { ...result, itam_only: withDivision };
}

// ── report ────────────────────────────────────────────────────────────────────
const BUCKET_TITLE: Record<string, string> = { "0-30": "Seen in the last 30 days", "31-60": "Seen 31–60 days ago", "61-90": "Seen 61–90 days ago", "90+": "Seen more than 90 days ago", never: "Never seen" };
const ITAM_COLS: Col<DriftRow & { division?: string }>[] = [
  ["Serial", (r) => r.serial], ["Name", (r) => r.name], ["User", (r) => r.user], ["Division", (r) => r.division], ["Model name*", (r) => r.modelName],
  ["Model ID", (r) => r.model], ["OS", (r) => r.os], ["Last seen", (r) => r.lastSeen], ["Days", (r) => r.daysSinceSeen], ["IP", (r) => r.address], ["Note", (r) => r.hostnameHint],
];

async function writeReport(deps: CrossDeps, args: Args) {
  const d = await drift(deps);
  const date = new Date().toISOString().slice(0, 10);
  const c = d.counts;
  let md = `# ITAM-only Macs (not in SimpleMDM) — ${date}\n\n${CONFIDENTIAL}` +
    `Source: ITAM/DEX · Match key: serial number vs SimpleMDM · ITAM Apple records: **${c.itam}** · SimpleMDM devices: **${c.mdm}** · Matched: **${c.matched}** · ITAM only: **${c.itam_only}** · SimpleMDM only: **${c.mdm_only}** (${c.mdm_only_macs} Macs, ${c.mdm_only_other} iOS/other) · Last seen = later of last login and last audit\n\n## Summary\n\n` +
    `| Last seen | ITAM-only devices |\n|---|---|\n${BUCKETS.map((b) => `| ${BUCKET_TITLE[b]} | ${d.itam_only_by_bucket[b]} |`).join("\n")}\n\n`;
  const csvs = [];
  for (const b of BUCKETS) {
    const rows = d.itam_only.filter((r) => r.bucket === b);
    if (!rows.length) continue;
    md += `# ${BUCKET_TITLE[b]} (${rows.length})\n\n${mdTable(ITAM_COLS, rows)}\n`;
    csvs.push(csvFrom(`itam-only-${b === "90+" ? "90plus" : b}.csv`, ITAM_COLS, rows));
  }
  md += `\\* Model name is derived from the ITAM model identifier using Apple's published model list; ITAM does not store it.\n\n_Generated ${date} by itam-dex-mcp (get_itam_mdm_drift). Read-only; nothing was changed in ITAM/DEX or SimpleMDM._\n`;
  csvs.push(csvFrom("itam-only-all.csv", ITAM_COLS, d.itam_only));
  const mdmCols: Col<(typeof d.mdm_only)[number]>[] = ["serial", "name", "model", "status", "lastSeen", "kind"].map((k) => [k, (r: any) => r[k]] as Col<any>);
  csvs.push(csvFrom("simplemdm-only.csv", mdmCols, d.mdm_only));
  const w = await writeDossier(deps.resolveOutDir, { prefix: "itam-drift", title: "ITAM-only Macs", footer: "ITAM-only Macs (not in SimpleMDM)", markdown: md, csvs, format: args.format });
  return { ...w, counts: d.counts, itam_only_by_bucket: d.itam_only_by_bucket };
}

// ── tool surface ──────────────────────────────────────────────────────────────
export const ITAM_CROSS_TOOLS: Tool[] = ITAMDEX_ENABLED ? [
  { name: "itam_query", description: "Run a read-only ITAM/DEX SQL SELECT and get rows back as objects keyed by column name (the raw SQL tools return bare arrays). computerOSFamily, computerOSType and computerOSVersion also get a readable `_text` column (Windows build numbers are not exact). Same read-only limits as itam_run_an_sql_query_get; the dialect has no LIMIT.",
    inputSchema: { type: "object", required: ["sql"], properties: { sql: { type: "string", description: "A single SELECT statement." } } } },
  { name: "itam_list_divisions", description: "ITAM/DEX divisions with the number of computers in each, plus how many computers have no division. Read-only.",
    inputSchema: { type: "object", properties: {} } },
  { name: "get_itam_mdm_drift", description: "Compare ITAM/DEX Apple computers with SimpleMDM devices by serial number. Returns counts, ITAM-only machines bucketed by last seen (0-30, 31-60, 61-90, 90+, never) with division and marketing model name, SimpleMDM-only devices (Mac vs iOS), duplicate serials, and hostname hints for replaced machines. Read-only.",
    inputSchema: { type: "object", properties: { summary_only: { type: "boolean", description: "Counts only, no row lists." }, bucket: { type: "string", enum: [...BUCKETS], description: "Only return ITAM-only rows in this last-seen bucket." } } } },
  { name: "itam_stale_cleanup_plan", description: "Propose which ITAM-only Macs (not in SimpleMDM) look retired: unseen for at least stale_days (default 90) or never seen. Proposal only — changes nothing.",
    inputSchema: { type: "object", properties: { stale_days: { type: "number", description: `Default ${STALE_DAYS_DEFAULT}.` } } } },
  { name: "generate_itam_drift_report", description: "Write the ITAM-only Macs report (PDF, Markdown, DOCX, CSVs per last-seen bucket plus SimpleMDM-only) to a reports folder, in the same A3 layout as the other fleet reports. Read-only against ITAM/DEX and SimpleMDM.",
    inputSchema: { type: "object", properties: { format: { type: "string", enum: ["all", "csv"], description: "Default all." } } } },
] : [];

export const itamCrossHandler = (deps: CrossDeps) => (name: string): ((a: Args) => Promise<unknown>) | undefined => {
  if (!ITAMDEX_ENABLED) return undefined;
  switch (name) {
    case "itam_query": return (a) => namedQuery(typeof a.sql === "string" ? a.sql : "");
    case "itam_list_divisions": return () => divisionsWithCounts();
    case "get_itam_mdm_drift": return async (a) => {
      const d = await drift(deps);
      if (a.summary_only === true) return { counts: d.counts, itam_only_by_bucket: d.itam_only_by_bucket, duplicate_serials: d.duplicate_serials };
      return typeof a.bucket === "string" ? { ...d, itam_only: d.itam_only.filter((r) => r.bucket === a.bucket) } : d;
    };
    case "itam_stale_cleanup_plan": return async (a) => staleCleanupPlan((await drift(deps)).itam_only, Number(a.stale_days) > 0 ? Number(a.stale_days) : STALE_DAYS_DEFAULT);
    case "generate_itam_drift_report": return (a) => writeReport(deps, a);
    default: return undefined;
  }
};
