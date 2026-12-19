// Собирает выбранные иконки game-icons.net (CC BY 3.0) в src/gameIcons.ts.
// Добавить иконку: впиши её имя в ICONS и запусти `npm run icons -w @dnd/client`.
// Имена смотри на https://game-icons.net (последняя часть адреса иконки).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const LOGO_COLOR = "#e8b84a"; // --gold из styles.css
const ICONS = [
  // логотип сайта (из него же собирается public/logo.svg)
  "laurels",
  // портрет персонажа без картинки
  "triton-head",
  // слоты экипировки
  "hand", "measure-tape", "fog", "scales", "expand", "treasure-map", "campfire", "hazard-sign", "two-coins",
  "biceps", "body-balance", "clover", "brain", "third-eye", "charm", "star-swirl",
  "weight-lifting-up", "muscular-torso", "acrobatic", "juggler", "hood", "gears", "scroll-unfurled", "magic-swirl", "magnifying-glass",
  "holy-symbol", "eyeball", "campfire", "medical-pack", "sherlock-holmes", "paw", "shouting", "domino-mask", "convince", "lips",
  "anvil-impact", "round-bottom-flask", "lyre", "compass",
  "broadsword", "breastplate", "visored-helm", "gauntlet", "boots", "cloak", "gem-pendant", "diamond-ring", "underwear", "belt-buckles",
  // состояния
  "fall-down", "broken-shield", "sword-in-stone", "halt", "flame", "weight-crush",
  "snail", "manacles", "cracked-shield", "slashed-shield", "push", "spear-hook", "invisible", "anchor",
  // действия и приёмы
  "fist", "fulguro-punch", "dice-twenty-faces-twenty",
  // таблицы критов
  "dice-twenty-faces-one", "knocked-out-stars", "knockout", "armor-downgrade", "broken-bone", "death-skull", "internal-injury",
  "surprised", "back-pain", "unbalanced", "foot-trip", "drop-weapon", "shattered-sword", "backstab", "sword-wound", "eye-target", "blindfold",
  // эффекты способностей и ходы
  "heart-plus", "bleeding-wound", "upgrade", "cursed-star",
  // процедурная экипировка: свитки и камни
  "scroll-quill", "soul-vessel", "crystal-shine", "cut-diamond",
  // алхимические ингредиенты
  "bee", "butterfly", "daisy", "fire-flower", "wheat", "beams-aura", "trash-can", "arrow-dunk", "potion-ball", "hourglass", "cycle", "player-next", "sands-of-time", "sparkles", "drop", "cancel",
  // груз
  "weight",
  // вкладки листа
  "spell-book", "drama-masks", "crossed-swords", "knapsack", "locked-chest", "heart-beats", "skills", "quill-ink",
  // разделы заметок
  "envelope",
  // картинки дома
  "house", "bed", "photo-camera",
  // редакторы мира
  "dna2", "castle", "sun-priest",
  // библиотека навыков: интерфейс и иконки навыков
  "book-cover", "open-book", "check-mark", "quill",
  "fireball", "ice-bolt", "lightning-arc", "frozen-orb", "healing", "magic-shield", "shield-reflect", "poison-bottle",
  "poison-gas", "sword-slice", "crossed-slashes", "arrow-flights", "wolf-head", "raven", "skull-crossed-bones", "sun",
  "earth-crack", "tornado", "water-splash", "magic-portal", "teleport", "aura", "fairy-wand", "rune-stone",
  "vortex", "burning-embers", "angel-wings", "psychic-waves", "crystal-ball", "ghost", "totem", "mighty-force",
  // библиотека предметов
  "cardboard-box", "ore", "wood-pile", "stone-pile", "gold-bar", "crystal-growth", "rolled-cloth", "rope-coil", "fish-scales",
  "fangs", "claw", "feather", "crossed-bones", "herbs-bundle", "mushroom", "plant-roots", "sunflower", "honey-jar",
  "powder", "spider-web", "bread", "meat", "roast-chicken", "cheese-wedge", "shiny-apple", "fish-cooked", "carrot",
  // инструменты стола
  "paint-brush", "arrow-cursor", "broom", "pawn", "wooden-crate", "open-treasure-chest",
  // знаки рождения и бросок состояния
  "dragon-head", "unstable-orb", "jellyfish", "shadow-follower", "unicorn", "candle-light", "moon", "jester-hat", "crown", "robber", "prayer",
  "perspective-dice-six-faces-random",
  // базовые расы
  "goblin-head", "dwarf-face", "spiked-dragon-head", "fish-monster", "lizardman", "orc-head", "elf-ear", "pan-flute", "imp", "fairy", "person",
  "woman-elf-face", "pine-tree", "evil-moon", "wave-crest", "sunrise",
  "wine-bottle", "pocket-watch", "matryoshka-dolls", "key", "candle-holder", "nautilus-shell", "water-flask",
];

const require = createRequire(import.meta.url);
const set = JSON.parse(readFileSync(require.resolve("@iconify-json/game-icons/icons.json"), "utf8"));
const missing = ICONS.filter((name) => !set.icons[name] && !set.aliases?.[name]);
if (missing.length) {
  console.error(`Нет таких иконок в game-icons: ${missing.join(", ")}`);
  process.exit(1);
}
const body = (name) => set.icons[name]?.body ?? set.icons[set.aliases[name].parent].body;
const lines = [...new Set(ICONS)].sort().map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify(body(name))},`);
const out = `// Сгенерировано scripts/game-icons.mjs — не редактируй вручную.
// Иконки: https://game-icons.net, авторы Lorc, Delapouite и другие, лицензия CC BY 3.0.
export const GAME_ICONS = {
${lines.join("\n")}
} as const;

export type GameIconName = keyof typeof GAME_ICONS;
`;
writeFileSync(new URL("../src/gameIcons.ts", import.meta.url), out);
// Логотип: значок вкладки и приложения. logo-192.png и logo-512.png — снимки этого файла.
writeFileSync(new URL("../public/logo.svg", import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#0e1a22"/>
  <g transform="translate(20 20) scale(.922)" color="${LOGO_COLOR}">${body("laurels")}</g>
</svg>
`);
console.log(`Записано иконок: ${lines.length}`);
