// Pure logic for the ITAM/DEX software audit, license compliance, report rows and user/computer connections.
// No I/O: the tools in integrations/itamAudit.ts feed these.
import { parseItamDate, daysSince } from "./itamDrift.js";

export type Row = Record<string, unknown>;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown) => (v == null ? "" : String(v).trim());

// ── report rows ───────────────────────────────────────────────────────────────
/** The rows endpoint selects a column by its readable name in snake case ("Unique Users" -> unique_users); column codes are ignored. */
export const fieldKey = (columnName: string): string => columnName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

export interface ReportColumn { code: string; name: string; kind: string; description: string }

/**
 * The report rows endpoint returns one column per request (`fields` takes a single column), so rows
 * arrive as one array per column; each entry holds `ident`, `type` and (when set) that column's value. Rebuild row objects keyed by the human column name. Duplicate
 * names get their code appended so nothing is overwritten.
 */
export function mergeColumnRows(columns: ReportColumn[], perColumn: Row[][], maxRows = Infinity): Row[] {
  const keys = new Map<string, number>();
  for (const c of columns) keys.set(c.name, (keys.get(c.name) ?? 0) + 1);
  const label = (c: ReportColumn) => ((keys.get(c.name) ?? 0) > 1 ? `${c.name} (${c.code})` : c.name);
  const byIdent = new Map<string, Row>();
  columns.forEach((c, i) => {
    for (const r of perColumn[i] ?? []) {
      const id = str(r.ident);
      const row = byIdent.get(id) ?? {};
      // The row's value key is a readable name ("entitled", "last_used"), not the column code, so take the one data key.
      const key = Object.keys(r).find((k) => k !== "ident" && k !== "type");
      row[label(c)] = key === undefined ? null : r[key] ?? null;
      byIdent.set(id, row);
    }
  });
  const order = (id: string) => (Number.isFinite(Number(id)) ? Number(id) : Infinity);
  return [...byIdent.entries()].sort((a, b) => order(a[0]) - order(b[0])).slice(0, maxRows).map(([, v]) => v);
}

// ── license compliance (from a saved ITAM compliance report) ──────────────────
export type ComplianceStatus = "under-licensed" | "over-licensed" | "compliant" | "no-data";

/** Uses ITAM's own Deficit / Surplus columns; falls back to Entitled vs Consumed when they are absent. */
export function classifyCompliance(row: Row): ComplianceStatus {
  const deficit = num(row["Deficit"]), surplus = num(row["Surplus"]);
  const entitled = num(row["Entitled"]), consumed = num(row["Consumed"]);
  if (deficit > 0) return "under-licensed";
  if (surplus > 0) return "over-licensed";
  if (!("Deficit" in row) && !("Surplus" in row)) {
    if (consumed > entitled) return "under-licensed";
    if (entitled > consumed) return "over-licensed";
  }
  return entitled === 0 && consumed === 0 ? "no-data" : "compliant";
}

export function summarizeCompliance(rows: Row[]) {
  const classified: Row[] = rows.map((r) => ({ ...r, Status: classifyCompliance(r) }));
  const count = (s: ComplianceStatus) => classified.filter((r) => r.Status === s).length;
  return {
    products: rows.length,
    under_licensed: count("under-licensed"), over_licensed: count("over-licensed"), compliant: count("compliant"), no_data: count("no-data"),
    total_deficit: classified.reduce((a, r) => a + num(r["Deficit"]), 0),
    total_surplus: classified.reduce((a, r) => a + num(r["Surplus"]), 0),
    rows: classified,
  };
}

// ── software audit (KSProducts) ───────────────────────────────────────────────
export interface Product { name: string; version: string; publisher: string; installs: number; status: number; category: string; endLife: string; supportEnd: string }
export const PRODUCT_STATUS: Record<number, string> = { 0: "Ignored", 1: "Related", 2: "Discovered" };

export function summarizeProducts(products: Product[], now: Date, top = 25) {
  const installed = products.filter((p) => p.installs > 0);
  const byInstalls = [...installed].sort((a, b) => b.installs - a.installs);
  const pub = new Map<string, { publisher: string; products: number; installs: number }>();
  for (const p of installed) {
    const k = p.publisher || "(unknown)";
    const cur = pub.get(k) ?? { publisher: k, products: 0, installs: 0 };
    pub.set(k, { ...cur, products: cur.products + 1, installs: cur.installs + p.installs });
  }
  const cat = new Map<string, number>();
  for (const p of installed) cat.set(p.category || "(uncategorized)", (cat.get(p.category || "(uncategorized)") ?? 0) + p.installs);
  const past = (date: string) => { const d = parseItamDate(date); return d !== null && d.getTime() <= now.getTime(); };
  const withDays = (p: Product, date: string) => ({ ...p, daysPast: daysSince(parseItamDate(date), now) });
  return {
    installed_products: installed.length,
    total_installs: installed.reduce((a, p) => a + p.installs, 0),
    top_installed: byInstalls.slice(0, top),
    top_publishers: [...pub.values()].sort((a, b) => b.installs - a.installs).slice(0, top),
    top_categories: [...cat.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([category, installs]) => ({ category, installs })),
    end_of_life_installed: installed.filter((p) => past(p.endLife)).map((p) => withDays(p, p.endLife)).sort((a, b) => b.installs - a.installs),
    support_ended_installed: installed.filter((p) => past(p.supportEnd) && !past(p.endLife)).map((p) => withDays(p, p.supportEnd)).sort((a, b) => b.installs - a.installs),
    uncategorized_installs: installed.filter((p) => !p.category).reduce((a, p) => a + p.installs, 0),
  };
}

// ── license assignments (KSLicensedComputers) ─────────────────────────────────
export interface Licensee { computerId: string; policyId: string; lastUsed: string; entitlements: number }

/** Policy ids differ in length between the SQL table and the REST list, so match by prefix. */
export function summarizeLicensees(rows: Licensee[], policyNames: Map<string, string>, now: Date, staleDays = 180) {
  // Only an unambiguous match counts: an empty id or a short prefix shared by several policies names none.
  const nameOf = (id: string) => {
    if (!id) return "";
    const exact = policyNames.get(id);
    if (exact !== undefined) return exact;
    const hits = [...policyNames].filter(([k]) => k && (k.startsWith(id) || id.startsWith(k)));
    return hits.length === 1 ? hits[0][1] : "";
  };
  const by = new Map<string, { policy_id: string; policy: string; seats: number; stale: number; never_used: number }>();
  for (const r of rows) {
    const cur = by.get(r.policyId) ?? { policy_id: r.policyId, policy: nameOf(r.policyId), seats: 0, stale: 0, never_used: 0 };
    const days = daysSince(parseItamDate(r.lastUsed), now);
    by.set(r.policyId, { ...cur, seats: cur.seats + 1, never_used: cur.never_used + (days === null ? 1 : 0), stale: cur.stale + (days !== null && days >= staleDays ? 1 : 0) });
  }
  return { assignments: rows.length, stale_days: staleDays, policies: [...by.values()].sort((a, b) => b.seats - a.seats) };
}

// ── user <-> computer connections ─────────────────────────────────────────────
export interface Machine { name: string; user: string; lastLogin: string; division: string; manufacturer: string }

/** Lab and kiosk machines log in with one generic account; it says nothing about who uses them. */
export const GENERIC_ACCOUNT = /^(user|users|admin|admins|administrator|student|students|guest|test|owner|default|lab|labuser|staff|public)$/i;
export const SHARED_ACCOUNT_MIN_COMPUTERS = 25;

export function summarizeConnections(machines: Machine[], now: Date, staleDays = 90, top = 25) {
  const withUser = machines.filter((m) => str(m.user));
  const all = new Map<string, Machine[]>();
  for (const m of withUser) all.set(m.user.trim(), [...(all.get(m.user.trim()) ?? []), m]);
  const isShared = (user: string, n: number) => GENERIC_ACCOUNT.test(user) || n >= SHARED_ACCOUNT_MIN_COMPUTERS;
  const byUser = new Map([...all].filter(([u, v]) => !isShared(u, v.length)));
  const stale = (m: Machine) => { const d = daysSince(parseItamDate(m.lastLogin), now); return d === null || d >= staleDays; };
  return {
    computers: machines.length,
    with_user: withUser.length,
    without_user: machines.length - withUser.length,
    distinct_users: byUser.size,
    shared_accounts: [...all].filter(([u, v]) => isShared(u, v.length)).map(([user, v]) => ({ user, computers: v.length })).sort((a, b) => b.computers - a.computers),
    users_with_multiple_computers: [...byUser].filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length).slice(0, top)
      .map(([user, v]) => ({ user, computers: v.length, names: v.map((m) => m.name) })),
    stale_user_assignments: withUser.filter(stale).length,
    stale_days: staleDays,
    unassigned_sample: machines.filter((m) => !str(m.user)).slice(0, top).map((m) => ({ name: m.name, division: m.division, last_login: m.lastLogin })),
  };
}


// ── custom reports: templates ─────────────────────────────────────────────────
// An ITAM report template is a module (what data), a time range, the columns to show, an optional slice
// filter and a title, all encoded in a `kcfg:///report?...` URI. Ranges are inferred from the start/stop
// dates of the saved reports on a real instance; they are not in the vendor spec.
export const TIME_RANGES: Record<string, string> = {
  td: "Trailing day", pw: "Previous week", tm: "Trailing month", pm: "Previous month", tq: "Trailing quarter",
  ty: "Trailing year", py: "Previous year", y: "Year to date", e: "All time",
};
export const DEFAULT_SLICES = ":";
const CODE_LEN = 4;

/** `show=namevverdpct` is the column codes concatenated, four characters each. */
export function splitShow(show: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + CODE_LEN <= show.length; i += CODE_LEN) out.push(show.slice(i, i + CODE_LEN));
  return out;
}

export interface CustomReportInput { moduleId: string; moduleName: string; category: string; range: string; columns: string[]; title: string; notes?: string; folder?: string; slices?: string }

export function buildReportUri(i: CustomReportInput): string {
  const q = new URLSearchParams({ id: i.moduleId, time: i.range, show: i.columns.join(""), slices: i.slices ?? DEFAULT_SLICES, title: i.title, notes: i.notes ?? "", sched: "none", replace: "1", folder: i.folder ?? "_" });
  return `kcfg:///report?${q.toString().replace(/\+/g, "%20")}`;
}

/** Template body in the shape ITAM returns for its own templates (name, module, range, uri, schedule flags). */
export function buildTemplateBody(i: CustomReportInput): Row {
  return { name: i.title, moduleid: i.moduleId, modulename: i.moduleName, category: i.category, uri: buildReportUri(i), folder: i.folder ?? "_",
    source: 0, frequency: "n", delay: 0, range: i.range, guest: 0, overwrite: 1, notes: i.notes ?? "" };
}

export function validateCustomReport(i: CustomReportInput, knownColumns: Set<string>): string[] {
  const problems: string[] = [];
  if (!i.title.trim()) problems.push("title is required");
  if (!(i.range in TIME_RANGES)) problems.push(`unknown time range "${i.range}" (use one of ${Object.keys(TIME_RANGES).join(", ")})`);
  if (!i.columns.length) problems.push("at least one column is required");
  const bad = i.columns.filter((c) => c.length !== CODE_LEN);
  if (bad.length) problems.push(`column codes must be ${CODE_LEN} characters: ${bad.join(", ")}`);
  const unknown = i.columns.filter((c) => c.length === CODE_LEN && knownColumns.size && !knownColumns.has(c));
  if (unknown.length) problems.push(`columns not seen in any saved report of this module (may still be valid): ${unknown.join(", ")}`);
  return problems;
}
