#!/usr/bin/env node
/**
 * Parameterized GDPR discovery / export / deletion helper.
 * Config: scripts/gdpr-data-toolkit.config.json
 *
 * Usage:
 *   node scripts/gdpr-data-toolkit.mjs discover --user-id <uuid>
 *   node scripts/gdpr-data-toolkit.mjs export --user-id <uuid> --out ./export.json
 *   node scripts/gdpr-data-toolkit.mjs erase --user-id <uuid> --confirm YES
 *
 * Requires env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * Erase ends with Auth admin deleteUser for the same user id when config.auth.deleteUser is true.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(__dirname, "gdpr-data-toolkit.config.json");

function loadConfig() {
  return JSON.parse(readFileSync(configPath, "utf8"));
}

function getClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const out = { cmd, userId: null, outFile: null, confirm: null };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--user-id") out.userId = rest[++i];
    else if (rest[i] === "--out") out.outFile = rest[++i];
    else if (rest[i] === "--confirm") out.confirm = rest[++i];
  }
  return out;
}

async function resolveDriverProfileId(supabase, userId) {
  const { data } = await supabase
    .from("driver_profiles")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  return data?.id ?? null;
}

async function discover(supabase, config, userId) {
  const driverProfileId = await resolveDriverProfileId(supabase, userId);
  const findings = [];

  for (const table of config.tables) {
    const col = table.userIdColumn || config.userIdColumn;
    let value = userId;
    if (table.resolveDriverIdFrom && !driverProfileId) {
      findings.push({ table: table.name, column: col, count: 0, skipped: "no driver_profiles.id" });
      continue;
    }
    if (table.resolveDriverIdFrom) value = driverProfileId;

    const { count, error } = await supabase
      .from(table.name)
      .select("*", { count: "exact", head: true })
      .eq(col, value);

    findings.push({
      table: table.name,
      column: col,
      count: error ? null : count,
      error: error?.message ?? null,
      export: !!table.export,
      delete: !!table.delete,
    });
  }

  return { userId, driverProfileId, findings };
}

async function exportData(supabase, config, userId) {
  const driverProfileId = await resolveDriverProfileId(supabase, userId);
  const payload = { userId, driverProfileId, exportedAt: new Date().toISOString(), tables: {} };

  for (const table of config.tables) {
    if (!table.export) continue;
    const col = table.userIdColumn || config.userIdColumn;
    let value = userId;
    if (table.resolveDriverIdFrom) {
      if (!driverProfileId) continue;
      value = driverProfileId;
    }
    const { data, error } = await supabase.from(table.name).select("*").eq(col, value);
    const key = `${table.name}:${col}`;
    payload.tables[key] = error ? { error: error.message } : data;
  }

  payload.buckets = config.buckets;
  return payload;
}

async function listStoragePaths(supabase, bucket, prefixes) {
  const paths = [];
  for (const prefix of prefixes) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix.replace(/\/$/, ""), {
      limit: 1000,
    });
    if (error) continue;
    for (const obj of data || []) {
      if (obj.name) paths.push(`${prefix.replace(/\/$/, "")}/${obj.name}`.replace(/^\//, ""));
    }
  }
  return paths;
}

async function erase(supabase, config, userId) {
  if (!config.auth?.deleteUser) {
    throw new Error("config.auth.deleteUser is false — refusing erase");
  }
  const driverProfileId = await resolveDriverProfileId(supabase, userId);
  const report = { deleted: [], errors: [], storage: [] };

  for (const bucket of config.buckets || []) {
    const prefixes = (bucket.pathPrefixes || []).map((p) =>
      p.replace("{userId}", userId).replace("{driverProfileId}", driverProfileId || "missing")
    ).filter((p) => !p.includes("missing"));
    const paths = await listStoragePaths(supabase, bucket.name, prefixes);
    if (paths.length) {
      const { error } = await supabase.storage.from(bucket.name).remove(paths);
      report.storage.push({ bucket: bucket.name, paths, error: error?.message ?? null });
    }
  }

  // Delete child tables that key off driver_profiles.id first, then profiles/roles.
  const ordered = [...config.tables].sort((a, b) => Number(!!b.resolveDriverIdFrom) - Number(!!a.resolveDriverIdFrom));
  for (const table of ordered) {
    if (!table.delete) continue;
    const col = table.userIdColumn || config.userIdColumn;
    let value = userId;
    if (table.resolveDriverIdFrom) {
      if (!driverProfileId) continue;
      value = driverProfileId;
    }
    const { error } = await supabase.from(table.name).delete().eq(col, value);
    if (error) report.errors.push({ table: table.name, error: error.message });
    else report.deleted.push({ table: table.name, column: col });
  }

  const { error: authErr } = await supabase.auth.admin.deleteUser(userId);
  if (authErr) report.errors.push({ table: "auth.users", error: authErr.message });
  else report.deleted.push({ table: "auth.users", column: "id" });

  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cmd || !["discover", "export", "erase"].includes(args.cmd)) {
    console.error("Usage: node scripts/gdpr-data-toolkit.mjs <discover|export|erase> --user-id <uuid> [--out file] [--confirm YES]");
    process.exit(1);
  }
  if (!args.userId) {
    console.error("--user-id is required");
    process.exit(1);
  }

  const config = loadConfig();
  const supabase = getClient();

  if (args.cmd === "discover") {
    const result = await discover(supabase, config, args.userId);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (args.cmd === "export") {
    const result = await exportData(supabase, config, args.userId);
    const text = JSON.stringify(result, null, 2);
    if (args.outFile) writeFileSync(args.outFile, text, "utf8");
    else console.log(text);
    return;
  }

  if (args.cmd === "erase") {
    if (args.confirm !== "YES") {
      console.error('Refuse erase without --confirm YES');
      process.exit(1);
    }
    const result = await erase(supabase, config, args.userId);
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
