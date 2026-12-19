import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const normalize = (text) => text.replace(/(?<![\p{L}\p{N}_])(\d+)[кК](?=\d+)/gu, "$1d");
const args = process.argv.slice(2);

if (args[0] === "--campaign" && args.length === 2) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(args[1]);
  const changed = {};
  db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
  try {
    for (const [table, key] of [["characters", "id"], ["kv", "key"], ["rolls", "id"]]) {
      const rows = db.prepare(`SELECT ${key} AS row_key, data FROM ${table}`).all();
      const update = db.prepare(`UPDATE ${table} SET data=? WHERE ${key}=?`);
      changed[table] = 0;
      for (const row of rows) {
        if (!/[кК]/u.test(row.data)) continue;
        let count = 0;
        const value = JSON.parse(row.data, (_, value) => {
          if (typeof value !== "string") return value;
          const next = normalize(value);
          if (next !== value) count++;
          return next;
        });
        if (count) {
          update.run(JSON.stringify(value), row.row_key);
          changed[table]++;
        }
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
  console.log(JSON.stringify(changed));
} else if (args.length === 0 || (args.length === 1 && args[0] === "--check")) {
  const check = args.includes("--check");
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root, encoding: "utf8",
  }).split("\0");
  const textExtensions = new Set([".md", ".txt", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".html", ".css", ".yml", ".yaml"]);
  let changed = 0;
  for (const file of new Set(files)) {
    if (!file || !textExtensions.has(extname(file)) ||
      /(?:^|\/)(?:dist(?:-[^/]*)?|node_modules|\.agents|\.codex|\.git|\.status-defaults-check)(?:\/|$)/.test(file)) continue;
    const path = new URL(file.split("/").map(encodeURIComponent).join("/"), new URL("../", import.meta.url));
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const next = normalize(text);
    if (text === next) continue;
    if (check) console.log(file);
    else writeFileSync(path, next, "utf8");
    changed++;
  }
  if (check && changed) process.exitCode = 1;
  console.log(`${changed} source files ${check ? "need normalization" : "normalized"}`);
} else {
  throw new Error("Usage: node scripts/normalize-dice.mjs [--check | --campaign PATH]");
}
