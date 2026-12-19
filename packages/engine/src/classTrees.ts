import { signSkillPoints } from "./birthSigns.ts";
import { CLASS_PRESETS, classPointType, characterClasses, type AbilityPointType } from "./abilityPoints.ts";
import { normalizeAction, type Ability } from "./actions.ts";
import type { Character, Item } from "./character.ts";
import { createEffect } from "./effects.ts";
import { FIGHTER_GRAPH, FIGHTER_PROFICIENCIES, fighterAbilities, fighterLearned, learnFighterSkill } from "./fighter.ts";
import { CLASS_CATALOGS } from "./classSkillCatalogs.ts";
import { catalogSkill, type CatalogRow, type Mechanic } from "./classSkillContent.ts";
import { buildSkillGraph, graphLearned, graphLock, type SkillGraph } from "./skillGraph.ts";
import type { RuleSet } from "./ruleset.ts";

interface ClassDesign {
  directions: [string, string, string, string, string, string];
  color: string;
}

export const CLASS_DESIGN: Record<string, ClassDesign> = {
  Fighter: { directions: ["Клинок", "Стойкость", "Манёвры", "Стрельба", "Сосредоточение", "Строй"], color: "gold" },
  Barbarian: { directions: ["Ярость", "Стойкость", "Натиск", "Инстинкт", "Движение", "Дикие земли"], color: "red" },
  Bard: { directions: ["Вдохновение", "Восстановление", "Контрпесня", "Влияние", "Клинок", "Исполнение"], color: "rose" },
  Wizard: { directions: ["Разрушение", "Ограждение", "Контроль", "Теория", "Провидение", "Иллюзии"], color: "blue" },
  Druid: { directions: ["Терновник", "Облик", "Живая роща", "Туман", "Мудрость чащи", "Звери"], color: "green" },
  Cleric: { directions: ["Излучение", "Исцеление", "Покров", "Изгнание", "Служение", "Оружие веры"], color: "cream" },
  Artificer: { directions: ["Инженерия", "Инфузии", "Алхимия", "Артиллерия", "Тактика", "Конструкты"], color: "copper" },
  Warlock: { directions: ["Заряды", "Проклятия", "Покров", "Клинок", "Фамильяр", "Тайное знание"], color: "violet" },
  Monk: { directions: ["Удары", "Шаг", "Оборона", "Восстановление", "Подавление", "Дисциплина"], color: "teal" },
  Paladin: { directions: ["Кара", "Возложение рук", "Ауры", "Бдительность", "Глас обета", "Стойкость"], color: "amber" },
  Rogue: { directions: ["Засада", "Манёвры", "Уклонение", "Ловкость рук", "Обман", "Тени"], color: "steel" },
  Ranger: { directions: ["Добыча", "Следопытство", "Стрельба", "Тропы", "Маскировка", "Спутник"], color: "sage" },
  Sorcerer: { directions: ["Стихии", "Длительность", "Преобразование", "Источник", "Поток", "Подавление"], color: "magenta" },
};

const proficiencies: Record<string, { count: number; ids?: string[] }> = {
  Barbarian: { count: 2, ids: ["athletics", "perception", "survival", "intimidation", "travel", "animals"] },
  Bard: { count: 3 },
  Wizard: { count: 2, ids: ["history", "magic", "medicine", "insight", "investigation", "religion"] },
  Druid: { count: 2, ids: ["perception", "survival", "magic", "medicine", "animals", "alchemy", "insight", "religion"] },
  Cleric: { count: 2, ids: ["history", "medicine", "insight", "religion", "persuasion"] },
  Artificer: { count: 2, ids: ["perception", "history", "sleight", "magic", "medicine", "alchemy", "investigation"] },
  Warlock: { count: 2, ids: ["intimidation", "history", "magic", "deception", "survival", "investigation", "religion"] },
  Monk: { count: 2, ids: ["acrobatics", "athletics", "history", "insight", "religion", "stealth"] },
  Paladin: { count: 2, ids: ["athletics", "intimidation", "medicine", "insight", "religion", "persuasion"] },
  Rogue: { count: 4, ids: ["acrobatics", "athletics", "perception", "performance", "intimidation", "sleight", "deception", "insight", "investigation", "stealth", "persuasion"] },
  Ranger: { count: 3, ids: ["athletics", "perception", "survival", "travel", "insight", "investigation", "stealth", "animals"] },
  Sorcerer: { count: 2, ids: ["intimidation", "magic", "deception", "insight", "religion", "persuasion"] },
};

export function classProficiencies(classId: string, rs: RuleSet) {
  const preset = classId === "Fighter" ? { count: 2, ids: FIGHTER_PROFICIENCIES } : proficiencies[classId];
  const skills = preset?.ids ? preset.ids.flatMap((id) => rs.skills.filter((skill) => skill.id === id)) : rs.skills;
  return { count: Math.min(preset?.count ?? 0, skills.length), skills };
}

const affinity: Partial<Record<Mechanic, string>> = {
  skill: "skill", attack: "offense", damage: "offense", spell: "offense", strike: "offense", flurry: "offense", rallySelf: "offense",
  lash: "offense", drain: "offense", surgeStrike: "offense", spellBoost: "offense",
  armor: "guard", guard: "guard", ward: "guard", unarmored: "guard", barrier: "guard", hp: "guard",
  wild: "guard", dampen: "guard", heal: "heal", rally: "heal", mana: "heal", cleanse: "heal",
  surge: "move", initiative: "move", speed: "move", focus: "skill",
  condition: "control", weakening: "control", stunning: "control", mark: "control", companion: "companion",
};

function makeGraph(id: string, type: AbilityPointType): SkillGraph {
  const catalog = CLASS_CATALOGS[id];
  const design = CLASS_DESIGN[id];
  const common = catalog.roots.map((row) => catalogSkill(row, type));
  const paths = design.directions.map((name, index) => {
    const row = catalog.roots[index];
    const role = affinity[row[3]];
    const routeKey = "route-" + index;
    const connectors: [CatalogRow, CatalogRow] = role === "offense"
      ? [[routeKey + "-focus", name + ": точность", 0, "attack"], [routeKey + "-force", name + ": сила удара", 0, "damage"]]
      : role === "guard" || role === "heal"
        ? [[routeKey + "-focus", name + ": выдержка", 0, "hp"], [routeKey + "-force", name + ": запас сил", 0, "mana"]]
        : role === "move" || role === "control"
          ? [[routeKey + "-focus", name + ": быстрый шаг", 0, "speed"], [routeKey + "-force", name + ": реакция", 0, "initiative"]]
          : [[routeKey + "-focus", name + ": наблюдение", 0, "skill", "perception"], [routeKey + "-force", name + ": чуткость", 0, "skill", "insight"]];
    common.push(...connectors.map((node) => catalogSkill(node, type)));
    return { name, spine: [row[0], ...connectors.map(([key]) => key)], branches: [] as string[], fork: [], lead: [] };
  });
  const branches = catalog.branches.map(([key, name, rows]) => {
    const count = new Map<string | undefined, number>();
    for (const row of rows) {
      const role = affinity[row[3]];
      count.set(role, (count.get(role) ?? 0) + 1);
    }
    const scores = paths.map((route, index) =>
      (count.get(affinity[catalog.roots[index][3]]) ?? 0) / Math.max(1, rows.length) - route.branches.length * .25);
    const index = scores.indexOf(Math.max(...scores));
    paths[index].branches.push(key);
    return { id: key, name, features: rows.map((row) => catalogSkill(row, type)) };
  }).filter((branch) => branch.features.length > 0);
  const ids = new Set(branches.map((branch) => branch.id));
  for (const route of paths) route.branches = route.branches.filter((key) => ids.has(key));
  return buildSkillGraph(id + ":root", common, paths, branches);
}

const graphs = new Map<string, SkillGraph>();

export function classSkillGraph(classId: string): SkillGraph | undefined {
  if (classId === "Fighter") return FIGHTER_GRAPH;
  const preset = CLASS_PRESETS.find(({ id }) => id === classId);
  if (!preset || !CLASS_CATALOGS[classId]) return;
  let graph = graphs.get(classId);
  if (!graph) {
    graph = makeGraph(classId, preset.abilityPointType);
    graphs.set(classId, graph);
  }
  return graph;
}

const skillBudget = (c: Character) => 3 + 2 * (Math.max(1, c.level) - 1) + signSkillPoints(c);

export function classSkillBudget(c: Character, classId: string): number {
  return characterClasses(c).some(({ id }) => id === classId) ? skillBudget(c) : 0;
}

export function classSkillPoints(c: Character, fighterSkills?: ReadonlySet<string>): number {
  const classes = characterClasses(c);
  if (!classes.length) return 0;
  const spent = classes.reduce((total, { id }) =>
    total + (id === "Fighter" && fighterSkills ? fighterSkills.size : classLearned(c, id).size), 0);
  return Math.max(0, skillBudget(c) - spent);
}

export function classLearned(c: Character, classId: string): Set<string> {
  if (classId === "Fighter") return fighterLearned(c);
  const budget = classSkillBudget(c, classId);
  const graph = budget > 0 ? classSkillGraph(classId) : undefined;
  return graph ? graphLearned(graph, budget, c.classInfo.learnedByClass?.[classId] ?? []) : new Set();
}

export function learnClassSkill(c: Character, classId: string, nodeId: string): boolean {
  if (classId === "Fighter") return learnFighterSkill(c, nodeId);
  const graph = classSkillGraph(classId);
  if (!graph) return false;
  const learned = classLearned(c, classId);
  if (graphLock(graph, classSkillBudget(c, classId), nodeId, learned, classSkillPoints(c))) return false;
  c.classInfo.learnedByClass = { ...c.classInfo.learnedByClass, [classId]: [...learned, nodeId] };
  return true;
}

export function classAbilities(c: Character, classId: string): Ability[] {
  if (classId === "Fighter") return fighterAbilities(c).map((ability) => ({ ...ability, resourceType: "RP" }));
  const graph = classSkillGraph(classId);
  if (!graph) return [];
  const type = classPointType(c, classId);
  return [...classLearned(c, classId)].flatMap((nodeId) => {
    const node = graph.byId.get(nodeId);
    if (!node?.cost) return [];
    const id = "class:" + classId + ":" + node.id;
    return [normalizeAction({
      id, name: node.name, mp: node.cost, resourceType: type,
      weaponStrikes: node.strikes, attack: !!node.strikes, damage: node.strikes ? "normal" : "none",
      contest: node.contest ?? "", summon: node.summon, note: node.text,
      effects: (node.effects ?? []).map((effect, n) => createEffect({ ...effect, id: id + ":" + n })),
    })];
  });
}

export function classSkillMods(c: Character, items: Item[]): [string, string, number][] {
  const armor = items.some((item) => item.slot === "torso" && (item.type === "lightArmor" || item.type === "heavyArmor"));
  const mods: [string, string, number][] = [];
  for (const { id } of characterClasses(c)) {
    if (id === "Fighter") continue;
    const graph = classSkillGraph(id);
    for (const nodeId of classLearned(c, id)) {
      const node = graph?.byId.get(nodeId);
      if (!node || (node.unarmored && armor)) continue;
      for (const [key, value] of Object.entries(node.mods ?? {})) if (value) mods.push([key, node.name, value]);
    }
  }
  return mods;
}
