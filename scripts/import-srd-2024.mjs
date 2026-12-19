import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const source = process.argv[2];
if (!source) throw new Error("Usage: node scripts/import-srd-2024.mjs <your5e/5e-srd-markdown/dnd/521/markdown>");

const files = (dir) => readdirSync(join(source, dir)).filter((name) => name.endsWith(".md")).sort();
const read = (dir, file) => readFileSync(join(source, dir, file), "utf8").replaceAll("\r\n", "\n").trim();
const slug = (value) => value.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plain = (value) => value.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  .replace(/^[#]+ /gm, "").replaceAll("**", "").replace(/(?<=\W|^)_|_(?=\W|$)/g, "")
  .replace(/^\|[ |:\-]+\|\s*$/gm, "").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

const rows = [];
function add(kind, group, name, body, fields = {}) {
  const id = `srd24:${kind}:${slug([group, name, kind === "class" ? fields.level : undefined].filter(Boolean).join(" "))}`;
  const description = plain(body);
  if (!description || rows.some((row) => row.id === id)) throw new Error(`Empty or duplicate SRD entry ${id}`);
  rows.push({ id, kind, group, name, description, ...fields });
}

const spellFields = /^- \*\*(Casting Time|Range|Components|Duration):\*\* (.+)$/gm;
const spellCounts = [27, 57, 57, 42, 34, 38, 31, 20, 17, 16];
for (const [level, expected] of spellCounts.entries()) {
  const dir = level ? `Spells/Level ${level}` : "Spells/Cantrip";
  const list = files(dir);
  if (list.length !== expected) throw new Error(`${dir}: expected ${expected}, found ${list.length}`);
  for (const file of list) {
    const text = read(dir, file);
    const header = text.match(/^# (.+)\n\n_(.+?)(?: \(([^)]+)\))?_\n/);
    const fields = Object.fromEntries([...text.matchAll(spellFields)].map((match) => [match[1], plain(match[2])]));
    if (!header || Object.keys(fields).length !== 4) throw new Error(`Invalid spell header: ${file}`);
    const [, name, school, classes] = header;
    const description = text.slice(header[0].length).replace(spellFields, "");
    add("spell", "", name, description, {
      level, classes: classes?.split(/,\s*/) ?? [], school: school.replace(/^Level \d+ | Cantrip$/g, ""),
      casting: fields["Casting Time"], range: fields.Range, duration: fields.Duration,
    });
  }
}

for (const name of readdirSync(join(source, "Classes")).sort()) {
  const dir = `Classes/${name}`;
  const sections = read(dir, `${name}.md`).split(/^## (.+)$/m);
  for (let i = 1; i < sections.length; i += 2) {
    const heading = sections[i];
    if (/^(Core |Becoming )/.test(heading)) continue;
    const group = heading.includes("Subclass:") ? `${name} · ${heading.split(": ")[1]}` : name;
    const features = sections[i + 1].split(/^### (.+)$/m);
    for (let j = 1; j < features.length; j += 2) {
      const title = features[j];
      const match = title.match(/^Level (\d+): (.+)$/);
      add("class", group, match?.[2] ?? title, features[j + 1], { classes: [name], ...(match && { level: Number(match[1]) }) });
    }
  }
}

function namedFeatures(kind, group, body, section) {
  const features = body.split(/^_\*\*(.+?)\*\*_ +/m);
  for (let i = 1; i < features.length; i += 2) {
    add(kind, group, features[i].replace(/\.$/, ""), features[i + 1], section ? { section } : {});
  }
}

for (const file of files("Species").filter((name) => name !== "Character Species.md")) {
  namedFeatures("species", file.slice(0, -3), read("Species", file));
}
for (const file of files("Feats").filter((name) => name !== "Feats.md")) {
  const text = read("Feats", file);
  const [, name, body] = text.match(/^# (.+)\n+([\s\S]+)$/);
  add("feat", "", name, body);
}

for (const file of files("Monsters")) {
  const text = read("Monsters", file);
  if (!/^- \*\*AC\*\*/m.test(text)) continue;
  const sections = text.split(/^## (.+)$/m);
  for (let i = 1; i < sections.length; i += 2) {
    const section = sections[i];
    if (/^(Traits|Actions|Bonus Actions|Reactions|Legendary Actions)$/.test(section)) {
      namedFeatures("monster", file.slice(0, -3), sections[i + 1], section);
    }
  }
}

const output = new URL("../packages/engine/src/srd2024.json", import.meta.url);
writeFileSync(output, `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n]\n`);
console.log(Object.fromEntries(
  Object.entries(Object.groupBy(rows, (row) => row.kind)).map(([kind, entries]) => [kind, entries.length]),
));
