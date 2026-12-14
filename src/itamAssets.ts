// Pure summaries over ITAM/DEX purchases, policies, devices and users. No I/O: the audit module fetches the rows.
import { parseItamDate } from "./itamDrift.js";
export type Row = Record<string, unknown>;
const s = (v: unknown): string => (v == null ? "" : String(v));
const DAY_MS = 86_400_000;
export const ASSET_STALE_DAYS = 90;

const tally = (rows: Row[], key: string, empty = "(none)"): { value: string; count: number }[] => {
  const m = new Map<string, number>();
  for (const r of rows) { const k = s(r[key]).trim() || empty; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
};
/** Days since an ISO or ITAM timestamp; null when blank or unparseable. */
export function daysAgo(v: unknown, now: Date): number | null {
  const text = s(v).trim();
  // ITAM's own M/D/YYYY format, or a full ISO date. Date.parse alone turns junk like "12" into a year 2000.
  const t = parseItamDate(text)?.getTime() ?? (/^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(text) : NaN);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now.getTime() - t) / DAY_MS)); // a future date is "today", never negative
}

export function summarizePurchases(rows: Row[]) {
  const list = rows.map((r) => ({ name: s(r.Name), product: s(r.Product), metric: s(r.Metric), entitlements: Number(r.Entitlements) || 0, status: s(r.Status), date: s(r.Date) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  return { total: list.length, entitlements: list.reduce((n, p) => n + p.entitlements, 0), by_status: tally(rows, "Status"), purchases: list };
}

/** Metric/Enforcement are numeric codes in ITAM; they are reported as-is, not decoded. */
export function summarizePolicies(rows: Row[]) {
  const enabled = rows.filter((r) => Number(r.Enabled) === 1).length;
  return { total: rows.length, enabled, disabled: rows.length - enabled, by_metric_code: tally(rows, "Metric"), by_enforcement_code: tally(rows, "Enforcement") };
}

export function summarizeDevices(rows: Row[], now: Date, staleDays = ASSET_STALE_DAYS, top = 15) {
  const age = rows.map((r) => daysAgo(r.LastSeen, now));
  const stale = rows.filter((_, i) => age[i] !== null && (age[i] as number) >= staleDays);
  const unattached = rows.filter((r) => !s(r.Computer).trim());
  return {
    total: rows.length, stale_days: staleDays,
    by_category: tally(rows, "Category"), by_status: tally(rows, "Status"), by_life_stage: tally(rows, "LifeStage"),
    top_manufacturers: tally(rows, "Manufacturer").slice(0, top),
    not_seen_recently: stale.length, never_seen: age.filter((a) => a === null).length, not_attached_to_a_computer: unattached.length,
    stale_sample: stale.slice(0, top).map((r) => ({ name: s(r.Name), category: s(r.Category), serial: s(r.SerialNumber), computer: s(r.Computer), last_seen: s(r.LastSeen) })),
  };
}

export function summarizeUsers(rows: Row[], now: Date, staleDays = ASSET_STALE_DAYS) {
  const ages = rows.map((r) => daysAgo(r.LastLogin, now));
  return {
    total: rows.length, stale_days: staleDays,
    with_computer: rows.filter((r) => s(r.Computer).trim()).length,
    no_login_in_stale_days: ages.filter((a) => a !== null && a >= staleDays).length,
    never_logged_in: ages.filter((a) => a === null).length,
  };
}
