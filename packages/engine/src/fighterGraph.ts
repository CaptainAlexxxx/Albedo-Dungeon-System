import { FIGHTER_ARCHETYPES, type FighterFeature } from "./fighterArchetypes.ts";
import { buildSkillGraph } from "./skillGraph.ts";

export type { SkillNode as FighterNode } from "./skillGraph.ts";

const routes = [
  { name: "Клинок", spine: ["dueling", "strong-grip", "great-weapon"], fork: ["two-weapons"],
    lead: ["extra-attack", "blade-tempo", "extra-attack-2", "cut-through", "unbroken-tempo", "extra-attack-3"],
    branches: ["champion", "viet", "dancer", "scofflaw", "edjet"] },
  { name: "Стойкость", spine: ["second-wind", "endurance", "defense"], fork: ["mariner", "tunnel-fighter"],
    lead: ["indomitable", "indomitable-2", "indomitable-3"],
    branches: ["bastion", "mercenary", "nightmare", "crucible", "vigilante"] },
  { name: "Манёвры", spine: ["unarmed-fighting", "balance", "superior-technique"], fork: ["blind-fighting"],
    lead: ["action-surge", "action-surge-2"],
    branches: ["battlemaster", "cavalier", "samurai", "griffon", "ghost"] },
  { name: "Стрельба", spine: ["throwing", "steady-hand", "archery"], fork: ["close-shooter"],
    lead: [],
    branches: ["arcane-archer", "skirmisher", "renegade", "gunslinger", "blood"] },
  { name: "Сосредоточение", spine: ["resolve", "observation", "focus"], fork: [], lead: [],
    branches: ["psi", "echo", "eldritch", "rune", "bone"] },
  { name: "Строй", spine: ["formation", "fieldcraft", "protection"], fork: ["interception"], lead: [],
    branches: ["war-master", "banneret", "shieldbearer", "scout"] },
];

const routeSkills: FighterFeature[] = [
  { id: "strong-grip", name: "Крепкий хват", text: "+1 к Силе.", mods: { "attr:str": 1 } },
  { id: "endurance", name: "Выносливость", text: "+3 к максимуму HP.", mods: { maxHp: 3 } },
  { id: "balance", name: "Равновесие", text: "+1 к Ловкости.", mods: { "attr:dex": 1 } },
  { id: "steady-hand", name: "Твёрдая рука", text: "+1 к попаданию оружием.", mods: { attack: 1 } },
  { id: "resolve", name: "Самообладание", text: "+1 к Мудрости.", mods: { "attr:wis": 1 } },
  { id: "observation", name: "Наблюдательность", text: "+2 к Проницательности.", mods: { "skill:insight": 2 } },
  { id: "focus", name: "Сосредоточенность", text: "+2 к Магии.", mods: { "skill:magic": 2 } },
  { id: "formation", name: "Шаг в строю", text: "+1 к инициативе.", mods: { initiative: 1 } },
  { id: "fieldcraft", name: "Полевое ремесло", text: "+2 к Выживанию.", mods: { "skill:survival": 2 } },
  { id: "blade-tempo", name: "Темп клинка", text: "+1 к инициативе.", mods: { initiative: 1 } },
  { id: "cut-through", name: "Тяжёлый след", text: "+1 к урону оружием.", mods: { damage: 1 } },
  { id: "unbroken-tempo", name: "Непрерывный натиск", text: "+2 к Атлетике.", mods: { "skill:athletics": 2 } },
];

export function buildFighterGraph(core: FighterFeature[], styles: FighterFeature[]) {
  return buildSkillGraph("fighter-root", [...core, ...styles, ...routeSkills], routes, FIGHTER_ARCHETYPES);
}
