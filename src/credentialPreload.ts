import { join } from "node:path";
import { CREDENTIALS_FILE_NAME, CredentialStore, credentialsPresent, fileRevision } from "./credentialStore.js";
import { reportsRoot } from "./reportFiles.js";

/**
 * Imported first by index.ts, so it runs before the ITAM/DEX client reads its environment.
 * Values saved from the admin page (see credentialStore.ts) replace the environment ones. Without
 * MCP_ADMIN_TOKEN there is nothing to decrypt with, and the file is left alone.
 */
export const credentialsFile = (): string => process.env.MCP_CREDENTIALS_FILE ?? join(reportsRoot(), CREDENTIALS_FILE_NAME);

/**
 * True when a saved file exists but cannot be read. Then NO ITAM/DEX credential is used, not even the
 * environment ones: silently falling back would bring back an old login that was meant to be replaced. The server
 * still starts so an admin can replace the credentials from the admin page.
 */
export let credentialsUnreadable = false;
/** Fingerprint of the saved file exactly as applied here (undefined when the store is off). */
export let appliedRevision: string | undefined;

const ITAM_ENV = ["ITAMDEX_TOKEN", "ITAMDEX_USERNAME", "ITAMDEX_PASSWORD"] as const;
/**
 * Saved credentials are an explicit opt-in (MCP_CREDENTIAL_STORE=1) and belong to the HTTP server only. That keeps one
 * credential source per deployment: on Fly the secrets are the source and no store exists, and a stdio client that shares
 * the reports folder keeps its own login.
 */
export const credentialStoreEnabled = (): boolean => process.env.MCP_CREDENTIAL_STORE === "1" && process.env.MCP_TRANSPORT === "http";

const adminToken = process.env.MCP_ADMIN_TOKEN;
if (!credentialStoreEnabled()) {
  // nothing to load
} else if (!adminToken || adminToken.length < 32) {
  // A saved file with no admin token to read it must not silently bring back an older environment value.
  if (credentialsPresent(credentialsFile())) failClosed("MCP_ADMIN_TOKEN is not set (or is too short) so it cannot be decrypted");
} else {
  try {
    const { values: saved, revision } = new CredentialStore(credentialsFile(), adminToken).loadWithRevision();
    appliedRevision = revision;
    for (const [name, value] of Object.entries(saved)) process.env[name] = value;
    // The saved choice of ITAM sign-in wins over the environment, so an old token there cannot outlive a switch.
    if (saved.ITAMDEX_DISABLED) for (const name of ITAM_ENV) delete process.env[name];
    else if (saved.ITAMDEX_TOKEN) { delete process.env.ITAMDEX_USERNAME; delete process.env.ITAMDEX_PASSWORD; }
    else if (saved.ITAMDEX_USERNAME || saved.ITAMDEX_PASSWORD) delete process.env.ITAMDEX_TOKEN;
    const names = Object.keys(saved);
    if (names.length) console.error(`[admin] using ${names.length} credential(s) saved from the admin page: ${names.join(", ")}`);
  } catch {
    failClosed("it cannot be decrypted (saved under another admin token, or damaged)");
  }
}

function failClosed(why: string): void {
  credentialsUnreadable = true;
  appliedRevision = fileRevision(credentialsFile());
  for (const name of ITAM_ENV) delete process.env[name];
  console.error(`[admin] ${credentialsFile()} exists but ${why}. ITAM/DEX is OFF until an admin replaces the credentials from the admin page; the old file is kept aside when they are.`);
}
