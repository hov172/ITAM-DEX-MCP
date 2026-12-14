// Risk tiers for ITAM write tools. The tier of each tool comes from the ITAM route table and is
// registered here at startup (see index.ts); nothing is hard-coded per tool.

export type RiskTier = "low" | "medium" | "high" | "critical";

export const WRITE_TIERS: Record<string, RiskTier> = {};

/** Tiers that need a confirm token before they run (while confirm mode is on). */
export const CONFIRM_TIERS: ReadonlySet<RiskTier> = new Set(["high", "critical"]);
