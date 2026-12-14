// ITAM/DEX <-> SimpleMDM drift: match by serial number, bucket ITAM-only machines by last-seen age.
// Pure functions only (no I/O) so they are unit-testable; the tools in integrations/itamCross.ts feed them.
import { modelName } from "./appleModels.js";

export interface ItamMac {
  serial: string | null; name: string; user: string; divisionId: number; model: string;
  lastLogin: string; lastAudit: string; mac: string; address: string; os?: string;
}
export interface MdmDevice { serial: string; name: string; model: string; status: string; lastSeen: string; }
export type Bucket = "0-30" | "31-60" | "61-90" | "90+" | "never";
export const BUCKETS: Bucket[] = ["0-30", "31-60", "61-90", "90+", "never"];
export const STALE_DAYS_DEFAULT = 90;
const DAY_MS = 86_400_000;

/** ITAM dates look like "7/03/2025 19:11:28" (M/DD/YYYY, 24h). Null when absent/unparseable. */
export function parseItamDate(s: unknown): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  // Date.UTC rolls "13/45/2025" over into a real date; only accept what round-trips.
  return d.getUTCMonth() === +m[1] - 1 && d.getUTCDate() === +m[2] ? d : null;
}

/** Last seen = the later of last login and last audit. */
export function lastSeen(r: Pick<ItamMac, "lastLogin" | "lastAudit">): Date | null {
  const ds = [parseItamDate(r.lastLogin), parseItamDate(r.lastAudit)].filter((d): d is Date => d !== null);
  return ds.length ? new Date(Math.max(...ds.map((d) => d.getTime()))) : null;
}

export function daysSince(d: Date | null, now: Date): number | null {
  return d ? Math.max(0, Math.floor((now.getTime() - d.getTime()) / DAY_MS)) : null;
}

export function bucketOf(days: number | null): Bucket {
  return days === null ? "never" : days <= 30 ? "0-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();
const hostKey = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().split(".")[0];
const isMac = (model: string) => /^(Mac|iMac)/i.test(model.trim());

export interface DriftRow extends ItamMac { lastSeen: string; daysSinceSeen: number | null; bucket: Bucket; modelName: string; hostnameHint: string; }

export function computeDrift(itam: ItamMac[], mdm: MdmDevice[], now: Date) {
  const mdmBySerial = new Map<string, MdmDevice[]>();
  for (const d of mdm) { const k = norm(d.serial); if (k) mdmBySerial.set(k, [...(mdmBySerial.get(k) ?? []), d]); }
  const itamBySerial = new Map<string, ItamMac[]>();
  for (const r of itam) { const k = norm(r.serial); if (k) itamBySerial.set(k, [...(itamBySerial.get(k) ?? []), r]); }
  const mdmByHost = new Map(mdm.map((d) => [hostKey(d.name), d] as const));

  const itamOnly: DriftRow[] = itam
    .filter((r) => { const k = norm(r.serial); return !k || !mdmBySerial.has(k); })
    .map((r) => {
      const seen = lastSeen(r); const days = daysSince(seen, now);
      const key = hostKey(r.name);
      const twin = key ? mdmByHost.get(key) : undefined;
      return {
        ...r, lastSeen: seen ? seen.toISOString().slice(0, 16).replace("T", " ") : "", daysSinceSeen: days, bucket: bucketOf(days),
        modelName: modelName(r.model),
        // Same hostname, different serial: usually a replacement machine, not the same device.
        hostnameHint: twin ? `same hostname as SimpleMDM ${twin.serial} (${twin.name})` : "",
      };
    })
    .sort((a, b) => (a.daysSinceSeen ?? 1e9) - (b.daysSinceSeen ?? 1e9));

  const mdmOnly = mdm.filter((d) => !itamBySerial.has(norm(d.serial)));
  const dupes = (m: Map<string, unknown[]>) => [...m].filter(([, v]) => v.length > 1).map(([k]) => k);
  return {
    counts: {
      itam: itam.length, mdm: mdm.length,
      matched: [...mdmBySerial.keys()].filter((k) => itamBySerial.has(k)).length,
      itam_only: itamOnly.length, mdm_only: mdmOnly.length,
      mdm_only_macs: mdmOnly.filter((d) => isMac(d.model)).length,
      mdm_only_other: mdmOnly.filter((d) => !isMac(d.model)).length,
      itam_without_serial: itam.filter((r) => !norm(r.serial)).length,
    },
    itam_only_by_bucket: Object.fromEntries(BUCKETS.map((b) => [b, itamOnly.filter((r) => r.bucket === b).length])),
    itam_only: itamOnly,
    mdm_only: mdmOnly.map((d) => ({ ...d, kind: isMac(d.model) ? "mac" : "ios/other" })),
    duplicate_serials: { itam: dupes(itamBySerial), simplemdm: dupes(mdmBySerial) },
  };
}

/** Read-only proposal: ITAM-only machines unseen for >= staleDays (or never) are retirement candidates. */
export function staleCleanupPlan(rows: DriftRow[], staleDays = STALE_DAYS_DEFAULT) {
  const candidates = rows.filter((r) => r.daysSinceSeen === null || r.daysSinceSeen >= staleDays);
  return {
    stale_days: staleDays,
    candidates: candidates.length,
    proposed_change: "Set ITAM division to 'Decommissioned' (or delete the record) — NOT applied; this tool only proposes.",
    rows: candidates,
  };
}
