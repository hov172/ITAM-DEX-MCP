// Read-only ITAM/DEX report, software-audit and connection tools. Reports are the saved ones in ITAM
// (usage, logins, license compliance, audits); software and license figures come from the product and
// license tables. Nothing here writes to ITAM/DEX.
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { ITAMDEX_ENABLED, itamHandler } from "./itamdex.js";
import { summarizePurchases, summarizePolicies, summarizeDevices, summarizeUsers } from "../itamAssets.js";
import { listAllPages, runSql, type CrossDeps } from "./itamCross.js";
import { CONFIDENTIAL, csvFrom, mdTable, writeDossier, type Col } from "./itamReportOut.js";
import {
  mergeColumnRows, fieldKey, splitShow, buildTemplateBody, validateCustomReport, TIME_RANGES, summarizeCompliance, summarizeProducts, summarizeLicensees, summarizeConnections, PRODUCT_STATUS,
  type ReportColumn, type CustomReportInput, type Row, type Product, type Licensee, type Machine,
} from "../itamSoftware.js";

type Args = Record<string, unknown>;
const POOL = 8;
const CACHE_MS = 5 * 60_000; // a saved report only changes when someone re-runs it in ITAM
const DEFAULT_ROWS = 500, EXPORT_ROWS = 20_000;
const META_FIELDS = "name,moduleid,modulename,category,folder,author,created,range,start,stop,size,runtime,ptype";

const itam = async <T,>(tool: string, args: Args): Promise<T> => {
  const h = itamHandler(tool);
  if (!h) throw new Error("ITAM/DEX is not configured (set ITAMDEX_TOKEN or ITAMDEX_USERNAME + ITAMDEX_PASSWORD).");
  return (await h(args)) as T;
};
async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(POOL, items.length) }, async () => { for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]); }));
  return out;
}
const s = (v: unknown) => (v == null ? "" : String(v));

// ── report catalog ────────────────────────────────────────────────────────────
export interface ReportMeta { id: string; name: string; moduleId: string; module: string; category: string; folder: string; author: string; created: string; range: string; start: string; stop: string; size: number; ptype: string }

let catalogCache: { at: number; data: ReportMeta[] } | null = null;
const columnCache = new Map<string, { at: number; data: ReportColumn[] }>();

async function catalog(): Promise<ReportMeta[]> {
  if (catalogCache && Date.now() - catalogCache.at < CACHE_MS) return catalogCache.data;
  // The report list takes no size/offset, so one request returns all of it (paging would only download it twice).
  const list = await itam<{ ident: string }[]>("itam_list_reports", {});
  if (!Array.isArray(list)) throw new Error("ITAM/DEX did not return a report list (is a proxy in the way, or an error?).");
  const metas = await pool(list, async (r) => {
    const d = await itam<Row>("itam_get_report", { report_id: r.ident, fields: META_FIELDS });
    return { id: r.ident, name: s(d.name), moduleId: s(d.moduleid), module: s(d.modulename), category: s(d.category), folder: s(d.folder), author: s(d.author), created: s(d.created), range: s(d.range), start: s(d.start), stop: s(d.stop), size: Number(d.size) || 0, ptype: s(d.ptype) };
  });
  const data = metas.sort((a, b) => b.created.localeCompare(a.created));
  catalogCache = { at: Date.now(), data };
  return data;
}

async function resolveReport(a: Args): Promise<ReportMeta> {
  const all = await catalog();
  const id = s(a.report_id), name = s(a.name).toLowerCase();
  const hit = id ? all.find((r) => r.id === id) : name ? all.find((r) => r.name.toLowerCase() === name) ?? all.find((r) => r.name.toLowerCase().includes(name)) : undefined;
  if (!hit) throw new Error(`No ITAM report matches ${id ? `id "${id}"` : name ? `name "${a.name}"` : "(give report_id or name)"}. Use itam_report_catalog to list them.`);
  return hit; // newest first, so a name that repeats resolves to the latest run
}

// ── report data ───────────────────────────────────────────────────────────────
async function reportColumns(id: string): Promise<ReportColumn[]> {
  const hit = columnCache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const list = await itam<{ ident: string }[]>("itam_list_columns", { report_id: id });
  const data = await pool(list, async (c) => {
    const d = await itam<Row>("itam_get_column", { report_id: id, column: c.ident });
    return { code: c.ident, name: s(d.name) || c.ident, kind: s(d.kind), description: s(d.description) };
  });
  columnCache.set(id, { at: Date.now(), data });
  return data;
}

async function reportData(meta: ReportMeta, maxRows: number) {
  const columns = await reportColumns(meta.id);
  // `fields` takes one column per request (by readable name, not code), and paging parameters are ignored.
  const perColumn = await pool(columns, (c) => itam<Row[]>("itam_list_rows", { report_id: meta.id, fields: fieldKey(c.name) }));
  const all = mergeColumnRows(columns, perColumn);
  return { report: meta, columns, total_rows: all.length, truncated: all.length > maxRows, rows: all.slice(0, maxRows) };
}

// ── compliance / software / connections data ──────────────────────────────────
async function complianceData(a: Args) {
  // Newest compliance report that actually holds figures; a freshly saved one can be an empty shell.
  const candidates = a.report_id || a.name ? [await resolveReport(a)] : (await catalog()).filter((r) => /compliance/i.test(r.name) || /^Compliance/i.test(r.module));
  if (!candidates.length) throw new Error("No saved ITAM compliance report found. Create one in ITAM (Compliance module) or pass report_id.");
  let first: { meta: ReportMeta; data: Awaited<ReturnType<typeof reportData>>; sum: ReturnType<typeof summarizeCompliance> } | null = null;
  for (const meta of candidates) {
    const data = await reportData(meta, EXPORT_ROWS);
    const sum = summarizeCompliance(data.rows);
    first ??= { meta, data, sum };
    if (sum.products > sum.no_data) { first = { meta, data, sum }; break; }
  }
  const { meta, data, sum } = first!;
  const empty = sum.products > 0 && sum.products === sum.no_data;
  return { report: meta, period: { range: meta.range, start: meta.start, stop: meta.stop }, columns: data.columns.map((c) => ({ name: c.name, description: c.description })), ...sum,
    note: empty ? "Every row in this saved report is empty (no entitlement or usage figures). Re-run the report in ITAM, or pass another report_id."
      : "Figures are a saved report for the period shown, not live. Re-run the report in ITAM to refresh it." };
}

async function softwareData(top: number, now: Date) {
  const [products, statusRows, tracked, licensees, policyList] = await Promise.all([
    runSql("SELECT productName, productVersion, productPublisher, productInstalls, productStatus, productCategory, productEndLifeDate, productSupportDate FROM KSProducts WHERE productInstalls > 0"),
    runSql("SELECT productStatus, COUNT(*) AS n FROM KSProducts GROUP BY productStatus"),
    runSql("SELECT COUNT(*) AS n FROM KSProducts WHERE productTracked = 1"),
    runSql("SELECT licenseeComputerID, licenseePolicyID, licenseeLastUsed, licenseeEntitlements FROM KSLicensedComputers"),
    listAllPages<{ ident: string; name?: string }>("itam_list_policies", { fields: "name" }).catch((e: unknown) => ({ rows: [] as { ident: string; name?: string }[], truncated: false, error: e instanceof Error ? e.message : String(e) })),
  ]);
  const policies = policyList.rows;
  const warnings = [
    ...("error" in policyList ? [`Policy names unavailable (${policyList.error}); policies are shown by id.`] : []),
    ...(policyList.truncated ? ["The policy list may be incomplete; some policy names can be blank."] : []),
  ];
  const prods: Product[] = products.map((r) => ({ name: s(r[0]), version: s(r[1]), publisher: s(r[2]), installs: Number(r[3]) || 0, status: Number(r[4]) || 0, category: s(r[5]), endLife: s(r[6]), supportEnd: s(r[7]) }));
  const lic: Licensee[] = licensees.map((r) => ({ computerId: s(r[0]), policyId: s(r[1]), lastUsed: s(r[2]), entitlements: Number(r[3]) || 0 }));
  const names = new Map(policies.map((p) => [p.ident, s(p.name)] as const));
  const byStatus = Object.fromEntries(statusRows.map((r) => [PRODUCT_STATUS[Number(r[0])] ?? `status ${r[0]}`, Number(r[1])]));
  return {
    product_catalog: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), by_status: byStatus, tracked_for_licensing: Number(tracked[0]?.[0] ?? 0) },
    ...summarizeProducts(prods, now, top),
    license_assignments: summarizeLicensees(lic, names, now),
    ...(warnings.length ? { warnings } : {}),
  };
}

async function connectionsData(a: Args, now: Date) {
  const rows = await runSql("SELECT computerName, computerUserName, computerLastLogin, computerDivisionID, computerManufacturer FROM KSComputers");
  const divs = new Map((await runSql("SELECT divisionID, divisionName FROM KSComputerDivisions")).map((r) => [Number(r[0]), s(r[1])]));
  const machines: Machine[] = rows.map((r) => ({ name: s(r[0]), user: s(r[1]), lastLogin: s(r[2]), division: divs.get(Number(r[3])) ?? "(none)", manufacturer: s(r[4]) }));
  return summarizeConnections(machines, now, Number(a.stale_days) > 0 ? Number(a.stale_days) : 90, Number(a.top) > 0 ? Number(a.top) : 25);
}

// ── assets: purchases, policies, devices, users ──────────────────────────────
/** Resource groups whose lists are read for availability only (counts), because they are empty or disabled on many servers. */
const PROBES: [string, string, Args][] = [
  ["products", "itam_list_products", {}], ["actions", "itam_list_actions", {}], ["action_models", "itam_list_action_models", {}],
  ["map_sets", "itam_list_map_sets", {}], ["date_ranges", "itam_list_date_ranges", {}], ["time_sets", "itam_list_time_sets", {}],
  ["remediation_scripts", "itam_list_remediation_scripts", {}], ["dex_settings", "itam_get_dex_settings", {}],
  // A read of a made-up command: a 404 is the same whether the queue is off or the command doesn't exist, so it can only show "enabled" when ITAM answers something else.
  ["command_queue", "itam_get_queued_command", { computer_id: "N00:00:00:00:00:00", command_id: "0" }],
];
const AMBIGUOUS_404 = new Set(["command_queue"]);
async function availability() {
  return pool(PROBES, async ([group, tool, args]) => {
    try { const r = await itam<unknown>(tool, args); return { group, status: "available", count: Array.isArray(r) ? r.length : 1 }; }
    catch (e) {
      const full = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ");
      const reason = full.slice(0, 60);
      const answered = !/\b404\b/.test(full) && /lacks permission|ITAM\/DEX \d{3}/.test(full); // e.g. 403: the endpoint exists but this account may not use it
      if (AMBIGUOUS_404.has(group) && !answered) return { group, status: "not confirmed", reason: "404 on a read: disabled, or just no such command. Not verified without sending one." };
      return { group, status: answered ? "available (access denied)" : "unavailable", reason };
    }
  });
}
async function assetsData(a: Args, now = new Date()) {
  const staleDays = Number(a.stale_days) > 0 ? Number(a.stale_days) : 90;
  const [purchases, policies, devices, users, groups] = await Promise.all([
    itam<Row[]>("itam_list_purchases", { fields: "Name,Product,Metric,Entitlements,Status,Date" }),
    itam<Row[]>("itam_list_policies", { fields: "Name,Enabled,Metric,Maximum,Enforcement" }),
    itam<Row[]>("itam_list_devices", { fields: "Name,Category,Manufacturer,Status,LifeStage,Computer,LastSeen,Division,SerialNumber" }),
    itam<Row[]>("itam_list_users", { fields: "Name,Computer,LastLogin" }),
    availability(),
  ]);
  return { purchases: summarizePurchases(purchases), policies: summarizePolicies(policies), devices: summarizeDevices(devices, now, staleDays), users: summarizeUsers(users, now, staleDays), api_groups: groups,
    note: "Purchases, policies, devices and users are read in one request each. Policy metric and enforcement are ITAM's numeric codes, shown undecoded." };
}

// ── custom report options ─────────────────────────────────────────────────────
interface TemplateInfo { id: string; name: string; moduleId: string; module: string; category: string; range: string; columns: string[]; slices: string; folder: string }
let templateCache: { at: number; data: TemplateInfo[] } | null = null;

async function templates(): Promise<TemplateInfo[]> {
  if (templateCache && Date.now() - templateCache.at < CACHE_MS) return templateCache.data;
  const list = await itam<{ ident: string }[]>("itam_list_templates", { fields: "name" });
  const data = await pool(list, async (t) => {
    const d = await itam<Row>("itam_get_template", { template_id: t.ident });
    const q = new URL(s(d.uri).replace("kcfg:///", "http://x/")).searchParams;
    return { id: t.ident, name: s(d.name), moduleId: s(d.moduleid), module: s(d.modulename), category: s(d.category), range: s(d.range), columns: splitShow(q.get("show") ?? ""), slices: q.get("slices") ?? "", folder: s(d.folder) };
  });
  templateCache = { at: Date.now(), data };
  return data;
}

/** Columns a module offers, as seen in its saved reports (the API has no "all columns of a module" call). */
async function moduleColumns(moduleId: string): Promise<ReportColumn[]> {
  const rep = (await catalog()).find((r) => r.moduleId === moduleId);
  return rep ? reportColumns(rep.id) : [];
}

async function reportOptions(a: Args) {
  const [cat, tpls] = await Promise.all([catalog(), templates()]);
  const modules = new Map<string, { module_id: string; module: string; category: string; saved_reports: number; example_report: string }>();
  for (const r of cat) {
    const cur = modules.get(r.moduleId);
    modules.set(r.moduleId, { module_id: r.moduleId, module: r.module, category: r.category, saved_reports: (cur?.saved_reports ?? 0) + 1, example_report: cur?.example_report ?? r.name });
  }
  for (const t of tpls) if (!modules.has(t.moduleId)) modules.set(t.moduleId, { module_id: t.moduleId, module: t.module, category: t.category, saved_reports: 0, example_report: "" });
  const wanted = s(a.module);
  const columns = wanted ? await moduleColumns(wanted) : undefined;
  return {
    modules: [...modules.values()].sort((x, y) => x.module.localeCompare(y.module)),
    time_ranges: TIME_RANGES,
    folders: [...new Set(cat.map((r) => r.folder).filter(Boolean))],
    templates: tpls,
    ...(columns ? { module_columns: { module_id: wanted, columns: columns.map((c) => ({ code: c.code, name: c.name, description: c.description })) } } : {}),
    how_to_create: "Plan one with itam_build_custom_report, then create it with itam_create_store_report (a write: needs ITAM_ALLOW_WRITES=true; dry_run first).",
    note: "Time ranges are inferred from saved reports' start/stop dates; modules and columns are those seen in existing saved reports and templates.",
  };
}

async function buildCustomReport(a: Args) {
  const [cat, tpls] = await Promise.all([catalog(), templates()]);
  const want = s(a.module).toLowerCase();
  const known = new Map([...cat.map((r) => [r.moduleId, { id: r.moduleId, name: r.module, category: r.category }] as const), ...tpls.map((t) => [t.moduleId, { id: t.moduleId, name: t.module, category: t.category }] as const)]);
  const mod = [...known.values()].find((m) => m.id === want) ?? [...known.values()].find((m) => m.name.toLowerCase().includes(want));
  if (!want || !mod) throw new Error(`Unknown module "${s(a.module)}". Use itam_report_options to list modules.`);
  const cols = await moduleColumns(mod.id);
  const byName = new Map(cols.map((c) => [c.name.toLowerCase(), c.code] as const));
  const tpl = tpls.find((t) => t.moduleId === mod.id);
  const requested = Array.isArray(a.columns) ? a.columns.map(String) : tpl?.columns ?? cols.map((c) => c.code);
  const codes = requested.map((c) => byName.get(c.toLowerCase()) ?? c);
  const input: CustomReportInput = { moduleId: mod.id, moduleName: mod.name, category: mod.category, range: s(a.range) || "pm", columns: codes, title: s(a.title), notes: s(a.notes), folder: s(a.folder) || undefined, slices: s(a.slices) || undefined };
  const known_codes = new Set([...cols.map((c) => c.code), ...(tpl?.columns ?? [])]);
  const problems = validateCustomReport(input, known_codes);
  const nameOf = new Map(cols.map((c) => [c.code, c.name] as const));
  return {
    module: mod, time_range: { code: input.range, label: TIME_RANGES[input.range] ?? "unknown" },
    columns: codes.map((code) => ({ code, name: nameOf.get(code) ?? "(not seen in saved reports)" })),
    unresolved: requested.filter((c) => !byName.has(c.toLowerCase()) && !known_codes.has(c)),
    problems, template: buildTemplateBody(input),
    next_step: "Nothing was created. To create this report in ITAM, call itam_create_store_report with body = template (dry_run first; writes need ITAM_ALLOW_WRITES=true). The template body follows ITAM's own templates but has not been verified against a live create.",
  };
}

/** Saves the planned report in ITAM. Registered as a write tool in index.ts, so dry_run / confirm token / audit apply. */
async function createCustomReport(a: Args) {
  const plan = await buildCustomReport(a);
  const real = plan.problems.filter((p) => !p.startsWith("columns not seen"));
  if (real.length) throw new Error(`Not created: ${real.join("; ")}`);
  if (plan.unresolved.length && a.allow_unseen_columns !== true)
    throw new Error(`Not created: unknown column(s) ${plan.unresolved.join(", ")}. Check the spelling against itam_report_options, or pass allow_unseen_columns:true.`);
  // The template URI replaces a saved report with the same title, so refuse a collision unless asked.
  const title = s(a.title).trim().toLowerCase();
  const [cat, tpls] = await Promise.all([catalog(), templates()]);
  if (a.overwrite !== true && [...cat, ...tpls].some((r) => r.name.trim().toLowerCase() === title))
    throw new Error(`Not created: a report or template titled "${s(a.title)}" already exists. Choose another title, or pass overwrite:true to replace it.`);
  const asTemplate = s(a.save_as) === "template";
  const created = await itam<unknown>(asTemplate ? "itam_create_template" : "itam_create_store_report", { body: plan.template });
  catalogCache = null; templateCache = null; // the new report must show up in the catalog straight away
  return { created: true, saved_as: asTemplate ? "template" : "report", title: s(a.title), module: plan.module, time_range: plan.time_range, warnings: plan.problems, itam_response: created };
}

// ── combined audit report ─────────────────────────────────────────────────────
async function writeAudit(deps: CrossDeps, a: Args) {
  const now = new Date(), date = now.toISOString().slice(0, 10);
  const [sw, conn, comp, assets] = await Promise.all([softwareData(25, now), connectionsData({}, now), complianceData({}).catch((e) => ({ error: e instanceof Error ? e.message : String(e) })), assetsData({}, now)]);
  const prodCols: Col[] = [["Product", (r) => r.name], ["Version", (r) => r.version], ["Publisher", (r) => r.publisher], ["Installs", (r) => r.installs], ["Category", (r) => r.category]];
  const eolCols: Col[] = [["Type", (r) => r.kind], ...prodCols, ["End of life", (r) => r.endLife], ["Support ended", (r) => r.supportEnd]];
  let md = `# ITAM software audit — ${date}\n\n${CONFIDENTIAL}Source: ITAM/DEX product, license and computer tables, plus the saved compliance report. Read-only.\n\n## Summary\n\n` +
    `| Measure | Value |\n|---|---|\n| Products in catalog | ${sw.product_catalog.total} |\n| Products installed on at least one computer | ${sw.installed_products} |\n| Total installs | ${sw.total_installs} |\n| Products tracked for licensing | ${sw.product_catalog.tracked_for_licensing} |\n| End-of-life products still installed | ${sw.end_of_life_installed.length} |\n| License assignments | ${sw.license_assignments.assignments} |\n| Computers | ${conn.computers} (${conn.without_user} with no user) |\n\n`;
  const csvs = [csvFrom("top-installed.csv", prodCols, sw.top_installed)];
  md += `## Most installed products\n\n${mdTable(prodCols, sw.top_installed)}\n`;
  const pubCols: Col[] = [["Publisher", (r) => r.publisher], ["Products", (r) => r.products], ["Installs", (r) => r.installs]];
  md += `## Top publishers\n\n${mdTable(pubCols, sw.top_publishers)}\n`; csvs.push(csvFrom("top-publishers.csv", pubCols, sw.top_publishers));
  const stale = [...sw.end_of_life_installed.map((p) => ({ ...p, kind: "End of life" })), ...sw.support_ended_installed.map((p) => ({ ...p, kind: "Support ended" }))];
  md += `## End-of-life and unsupported software still installed (${stale.length})\n\n${stale.length ? mdTable(eolCols, stale) : "_None: no installed product has an end-of-life or support-end date in the past._\n"}\n`;
  if (stale.length) csvs.push(csvFrom("end-of-life.csv", eolCols, stale));
  const polCols: Col[] = [["Policy", (r) => r.policy || r.policy_id], ["Seats", (r) => r.seats], [`Unused ${sw.license_assignments.stale_days}+ days`, (r) => r.stale], ["Never used", (r) => r.never_used]];
  md += `## License assignments by policy\n\n${mdTable(polCols, sw.license_assignments.policies)}\n`; csvs.push(csvFrom("license-assignments.csv", polCols, sw.license_assignments.policies));
  if ("error" in comp) md += `## License compliance\n\n_Not available: ${comp.error}_\n\n`;
  else {
    const cc: Col[] = [["Product", (r) => r["Name"]], ["Version", (r) => r["Version"]], ["Metric", (r) => r["Metric"]], ["Entitled", (r) => r["Entitled"]], ["Consumed", (r) => r["Consumed"]], ["Deficit", (r) => r["Deficit"]], ["Surplus", (r) => r["Surplus"]], ["Status", (r) => r["Status"]]];
    md += `## License compliance — ${comp.report.name} (${comp.period.start.slice(0, 10)} to ${comp.period.stop.slice(0, 10)})\n\nUnder-licensed: **${comp.under_licensed}** · Over-licensed: **${comp.over_licensed}** · Compliant: **${comp.compliant}** · No data: **${comp.no_data}**\n\n${mdTable(cc, comp.rows)}\n_${comp.note}_\n\n`;
    csvs.push(csvFrom("license-compliance.csv", cc, comp.rows));
  }
  md += `## User and computer connections\n\nComputers with a user: **${conn.with_user}** · without: **${conn.without_user}** · distinct users: **${conn.distinct_users}** · assignments with no login in ${conn.stale_days}+ days: **${conn.stale_user_assignments}**\n\n`;
  const multi: Col[] = [["User", (r) => r.user], ["Computers", (r) => r.computers], ["Names", (r) => (r.names as string[]).join(", ")]];
  md += `### Users with more than one computer\n\n${conn.users_with_multiple_computers.length ? mdTable(multi, conn.users_with_multiple_computers) : "_None._\n"}\n`;
  csvs.push(csvFrom("user-connections.csv", multi, conn.users_with_multiple_computers));
  const purCols: Col[] = [["Purchase", (r) => r.name], ["Product", (r) => r.product], ["Metric", (r) => r.metric], ["Entitlements", (r) => r.entitlements], ["Status", (r) => r.status], ["Date", (r) => r.date]];
  md += `## Purchases\n\n${assets.purchases.total} purchase records, ${assets.purchases.entitlements} entitlements in total.\n\n${mdTable(purCols, assets.purchases.purchases)}\n`; csvs.push(csvFrom("purchases.csv", purCols, assets.purchases.purchases));
  const pc = assets.policies, dv = assets.devices, us = assets.users;
  md += `## Policies, devices and users\n\nPolicies: **${pc.total}** (${pc.enabled} enabled, ${pc.disabled} disabled) · Users: **${us.total}** (${us.with_computer} with a computer, ${us.no_login_in_stale_days} no login in ${us.stale_days}+ days) · Peripheral devices: **${dv.total}** (${dv.not_seen_recently} not seen in ${dv.stale_days}+ days, ${dv.not_attached_to_a_computer} not attached to a computer)\n\n`;
  const vc: Col<{ value: string; count: number }>[] = [["Value", (r) => r.value], ["Devices", (r) => r.count]];
  md += `### Devices by category\n\n${mdTable(vc, dv.by_category)}\n### Devices by life stage\n\n${mdTable(vc, dv.by_life_stage)}\n### Top device manufacturers\n\n${mdTable(vc, dv.top_manufacturers)}\n`;
  csvs.push(csvFrom("devices-by-category.csv", vc, dv.by_category));
  const apiCols: Col[] = [["Group", (r) => r.group], ["Status", (r) => r.status], ["Records", (r) => r.count ?? ""], ["Reason", (r) => r.reason ?? ""]];
  md += `### ITAM API groups on this server\n\n${mdTable(apiCols, assets.api_groups)}\n`;
  md += `\n_Generated ${date} by itam-dex-mcp (generate_itam_audit_report). Read-only; nothing was changed in ITAM/DEX._\n`;
  const w = await writeDossier(deps.resolveOutDir, { prefix: "itam-audit", title: "ITAM software audit", footer: "ITAM software audit", markdown: md, csvs, format: a.format });
  return { ...w, installed_products: sw.installed_products, eol_installed: sw.end_of_life_installed.length, compliance: "error" in comp ? comp.error : { under: comp.under_licensed, over: comp.over_licensed } };
}

async function exportReport(deps: CrossDeps, a: Args) {
  const meta = await resolveReport(a);
  const data = await reportData(meta, Number(a.max_rows) > 0 ? Number(a.max_rows) : EXPORT_ROWS);
  const cols: Col[] = data.columns.map((c) => [c.name, (r: Row) => r[c.name]] as Col);
  const colDesc: Col<ReportColumn>[] = [["Column", (c) => c.name], ["Description", (c) => c.description]];
  const md = `# ${meta.name} — ITAM report\n\n${CONFIDENTIAL}Report: **${meta.name}** (${meta.module}) · Category: ${meta.category} · Folder: ${meta.folder} · Author: ${meta.author} · Created: ${meta.created}\n\nPeriod: ${meta.start} to ${meta.stop} (${meta.range}) · Rows: **${data.rows.length}**${data.truncated ? ` of ${data.total_rows}` : ""}\n\n## Data\n\n${mdTable(cols, data.rows)}\n## Columns\n\n${mdTable(colDesc, data.columns.filter((c) => c.description))}\n_Generated ${new Date().toISOString().slice(0, 10)} by itam-dex-mcp (export_itam_report). Read-only._\n`;
  const w = await writeDossier(deps.resolveOutDir, { prefix: "itam-report", title: meta.name, footer: `ITAM report — ${meta.name}`, markdown: md, csvs: [csvFrom("report.csv", cols, data.rows)], format: a.format });
  return { ...w, report: meta.name, rows: data.rows.length, total_rows: data.total_rows };
}

// ── tool surface ──────────────────────────────────────────────────────────────
const REPORT_ARGS = { report_id: { type: "string", description: "Saved report id (from itam_report_catalog)." }, name: { type: "string", description: "Or a report name (exact, else contains); the newest match wins." } };
export const ITAM_AUDIT_TOOLS: Tool[] = ITAMDEX_ENABLED ? [
  { name: "itam_report_catalog", description: "Every saved ITAM/DEX report with its module, category, folder, author, created date, period and size, newest first. Optional filters. Read-only.",
    inputSchema: { type: "object", properties: { category: { type: "string" }, name_contains: { type: "string" } } } },
  { name: "itam_report_data", description: "Read a saved ITAM/DEX report: columns with descriptions, and rows as objects keyed by readable column name. Use itam_report_catalog to find one. Read-only.",
    inputSchema: { type: "object", properties: { ...REPORT_ARGS, max_rows: { type: "number", description: `Default ${DEFAULT_ROWS}.` } } } },
  { name: "export_itam_report", description: "Export a saved ITAM/DEX report to a reports folder as an A3 PDF, Markdown, DOCX and CSV, in the same layout as the other fleet reports. Read-only.",
    inputSchema: { type: "object", properties: { ...REPORT_ARGS, max_rows: { type: "number", description: `Default ${EXPORT_ROWS}.` }, format: { type: "string", enum: ["all", "csv"] } } } },
  { name: "itam_report_options", description: "What can go into a custom ITAM/DEX report: the report modules in use (with saved-report counts), time ranges, folders, and the built-in templates with their columns. Pass module to also list that module's columns. Read-only.",
    inputSchema: { type: "object", properties: { module: { type: "string", description: "A module id (e.g. 24200) to list its columns." } } } },
  { name: "itam_build_custom_report", description: "Plan a custom ITAM/DEX report without creating it: choose a module, time range, columns (names or 4-letter codes) and title, and get the validated template body to pass to itam_create_store_report. Read-only; creating the report is a separate gated write.",
    inputSchema: { type: "object", required: ["module", "title"], properties: { module: { type: "string", description: "Module id or part of its name, e.g. 24200 or Compliance." }, title: { type: "string" }, range: { type: "string", description: "Time range code (see itam_report_options). Default pm (previous month)." }, columns: { type: "array", items: { type: "string" }, description: "Column names or codes. Default: the module's template or saved report columns." }, notes: { type: "string" }, folder: { type: "string" }, slices: { type: "string", description: "ITAM slice filter. Default ':' (everything)." } } } },
  { name: "itam_create_custom_report", description: "WRITE — Create (save) a custom report in ITAM/DEX from a module, time range, columns and title (same inputs as itam_build_custom_report; plan with that first). save_as=report (default) stores and runs it via POST /report/items; save_as=template saves a reusable template via POST /report/templates. Rejects invalid plans without calling ITAM.",
    inputSchema: { type: "object", required: ["module", "title"], properties: { module: { type: "string" }, title: { type: "string" }, range: { type: "string", description: "Time range code. Default pm." }, columns: { type: "array", items: { type: "string" } }, notes: { type: "string" }, folder: { type: "string" }, slices: { type: "string" }, save_as: { type: "string", enum: ["report", "template"], description: "Default report." }, overwrite: { type: "boolean", description: "Replace an existing saved report or template with the same title. Default false: refused." }, allow_unseen_columns: { type: "boolean", description: "Allow column names/codes that no saved report uses. Default false: refused." } } } },
  { name: "itam_license_compliance", description: "License compliance from a saved ITAM compliance report: each product classified under-licensed, over-licensed, compliant or no-data, with totals and column descriptions. Defaults to the newest License Compliance report. Figures are for the saved period, not live.",
    inputSchema: { type: "object", properties: REPORT_ARGS } },
  { name: "itam_software_audit", description: "Software audit from the ITAM/DEX product and license tables: most installed products, top publishers and categories, end-of-life or unsupported software still installed, products tracked for licensing, and license assignments by policy with unused seats. Read-only.",
    inputSchema: { type: "object", properties: { top: { type: "number", description: "Rows per list. Default 25." } } } },
  { name: "itam_assets_overview", description: "ITAM/DEX assets beyond computers: purchases (entitlements by status), license policies (enabled/disabled), peripheral devices (category, manufacturer, life stage, not seen recently, not attached to a computer), users, and which API groups (actions, maps, date ranges, DEX, remediation...) hold data on this server. Read-only.",
    inputSchema: { type: "object", properties: { stale_days: { type: "number", description: "Default 90." } } } },
  { name: "itam_user_connections", description: "Which users are tied to which ITAM computers: computers with and without a user, users with several computers, assignments with no recent login. Read-only.",
    inputSchema: { type: "object", properties: { stale_days: { type: "number", description: "Default 90." }, top: { type: "number", description: "Default 25." } } } },
  { name: "generate_itam_audit_report", description: "Write the ITAM software audit (installed software, end-of-life, license assignments, compliance, user connections) as an A3 PDF/Markdown/DOCX plus CSVs. Read-only.",
    inputSchema: { type: "object", properties: { format: { type: "string", enum: ["all", "csv"] } } } },
] : [];

export const itamAuditHandler = (deps: CrossDeps) => (name: string): ((a: Args) => Promise<unknown>) | undefined => {
  if (!ITAMDEX_ENABLED) return undefined;
  switch (name) {
    case "itam_report_catalog": return async (a) => {
      const cat = s(a.category).toLowerCase(), q = s(a.name_contains).toLowerCase();
      const rows = (await catalog()).filter((r) => (!cat || r.category.toLowerCase() === cat) && (!q || r.name.toLowerCase().includes(q)));
      return { count: rows.length, reports: rows };
    };
    case "itam_report_data": return async (a) => reportData(await resolveReport(a), Number(a.max_rows) > 0 ? Number(a.max_rows) : DEFAULT_ROWS);
    case "export_itam_report": return (a) => exportReport(deps, a);
    case "itam_report_options": return (a) => reportOptions(a);
    case "itam_build_custom_report": return (a) => buildCustomReport(a);
    case "itam_assets_overview": return (a) => assetsData(a);
    case "itam_create_custom_report": return (a) => createCustomReport(a);
    case "itam_license_compliance": return (a) => complianceData(a);
    case "itam_software_audit": return (a) => softwareData(Number(a.top) > 0 ? Number(a.top) : 25, new Date());
    case "itam_user_connections": return (a) => connectionsData(a, new Date());
    case "generate_itam_audit_report": return (a) => writeAudit(deps, a);
    default: return undefined;
  }
};

/** Risk tier for the write tool above; joined to the shared write gate in index.ts. */
export const ITAM_AUDIT_WRITE_TIERS: Record<string, "high"> = ITAMDEX_ENABLED ? { itam_create_custom_report: "high" } : {};
