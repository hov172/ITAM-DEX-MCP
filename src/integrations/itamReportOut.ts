import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
// Shared by the ITAM/DEX report tools: markdown helpers and one place that writes a Dossier
// (A3 PDF + Markdown + DOCX + CSVs + manifest) in the same layout as the other fleet reports.
import { Dossier } from "../reports/engine/dossier.js";

export const esc = (s: unknown): string => String(s ?? "").replace(/\\/g, "\\\\").replace(/([|`\[\]])/g, "\\$1").replace(/\n/g, " ").replace(/</g, "&lt;").trim() || "—";
export type Col<R = any> = [header: string, get: (r: R) => unknown];
export const mdTable = <R,>(cols: Col<R>[], rows: R[]): string =>
  `| ${cols.map((c) => c[0]).join(" | ")} |\n|${cols.map(() => "---").join("|")}|\n${rows.map((r) => `| ${cols.map((c) => esc(c[1](r))).join(" | ")} |`).join("\n")}\n`;

export interface CsvSpec { name: string; columns: string[]; rows: Record<string, unknown>[] }
export const csvFrom = <R,>(name: string, cols: Col<R>[], rows: R[]): CsvSpec =>
  ({ name, columns: cols.map((c) => c[0]), rows: rows.map((r) => Object.fromEntries(cols.map((c) => [c[0], c[1](r)]))) });

export const CONFIDENTIAL = "> **Confidential** — contains device identifiers and user names. Local-only; delete when no longer needed.\n\n";

export async function writeDossier(
  resolveOutDir: (rel: string) => string,
  o: { prefix: string; title: string; footer: string; markdown: string; csvs: CsvSpec[]; format?: unknown },
) {
  const doc = new Dossier({ title: o.title, pageStyle: "a3-landscape", footerTitle: o.footer, mdName: "report.md" });
  doc.bodyMarkdown(o.markdown);
  for (const c of o.csvs) doc.dataCsv(c.name, c.columns.map((k) => ({ key: k, header: k })), c.rows as any);
  const iso = new Date().toISOString();
  // One folder per run, reserved before anything is written: two exports in the same second must never share one.
  const rel = `reports/${o.prefix}-${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
  let outDir = resolveOutDir(rel);
  mkdirSync(dirname(outDir), { recursive: true });
  for (let n = 2; ; n++) {
    try { mkdirSync(outDir); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      outDir = resolveOutDir(`${rel}-${n}`);
    }
  }
  const w = await doc.write(outDir, { format: o.format === "csv" ? "csv" : "all" });
  return { outDir: w.outDir, files: w.files.map((f) => f.name), skipped: w.skipped };
}
