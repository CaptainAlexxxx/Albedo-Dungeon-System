import {flushCampaignSheet} from "./net";
import { createContext, useContext, useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  applyRest,characterClasses,classLearned,
  pointTypeForCheck,
  arrangeInventory,
  computeSheet,
  createCharacter,
  configureClass,
  findClassPreset,
  classProficiencies,
  defaultRuleset,
  libraryStatus,
  roll,
  settleDowned,
  uid,
  type Character,
  type ClientMessage,
  type ComputedSheet,
  type Item,
  type PointCheck,
  type RollLogEntry,
  type RuleSet,
} from "@dnd/engine";
import { personalBag, updateGmCharacter, useNet } from "./net";

export type RollMode = "normal" | "adv" | "dis";
type RollOptions = { check?: boolean; character?: Character; pointCheck?: PointCheck };
type RollHook = (entry: RollLogEntry, pointCheck?: Extract<ClientMessage, { type: "roll" }>["pointCheck"]) => void;

interface State {
  ruleset: RuleSet;
  characters: Record<string, Character>;
  activeId: string;
  editMode: boolean;
  rollMode: RollMode;
  rolls: RollLogEntry[];

  update: (fn: (c: Character) => void, id?: string) => void;
  select: (id: string) => void;
  addCharacter: (classId: string, proficiencies?: string[],setup?:(character:Character)=>void) => boolean;
  importCharacter: (c: Character) => void;
  deleteCharacter: (id: string) => void;
  setEditMode: (v: boolean) => void;
  setRollMode: (m: RollMode) => void;
  rest: () => void;
  /** check=true — это проверка d20, к ней применяется режим преимущества/помехи */
  doRoll: (label: string, notation: string, opts?: RollOptions) => RollLogEntry | null;
  /** запись в журнал без броска (срабатывание эффекта) */
  addNote: (label: string, opts?: { who?: string }) => void;
  /** добавить броски, пришедшие с сервера (без дублей) */
  mergeRolls: (entries: RollLogEntry[]) => void;
  clearRolls: () => void;
}

/** Вызывается после каждого локального броска (сетевой слой отправляет его мастеру). */
let rollHook: RollHook | null = null;
export function setRollHook(fn: RollHook | null) {
  rollHook = fn;
}

/** Пустой лист для расчётов, пока на устройстве нет ни одного персонажа (например, у мастера). Не сохраняется. */
const blank = createCharacter(defaultRuleset);

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      ruleset: defaultRuleset,
      characters: {},
      activeId: "",
      editMode: false,
      rollMode: "normal",
      rolls: [],

      update: (fn, id) =>
        set((s) => {
          const cur = s.characters[id ?? s.activeId];
          if (!cur) return s;
          const next = structuredClone(cur);
          fn(next);
          settleDowned(next);
          const net=useNet.getState();
          if(next.classInfo.fighter?.learned.length!==cur.classInfo.fighter?.learned.length||JSON.stringify(next.classInfo.learnedByClass)!==JSON.stringify(cur.classInfo.learnedByClass))for(const {id:classId} of characterClasses(next)){
            const nodeId=[...classLearned(next,classId)].find(node=>!classLearned(cur,classId).has(node));
            if(nodeId&&net.role==="player"&&net.table?.adventure&&next.level===cur.level&&next.classInfo.name===cur.classInfo.name){
              const scene=net.table.adventure.scene;
              void flushCampaignSheet(cur.id).then(ok=>{if(ok)net.send({type:"expedition",scene,action:"learn",classId,nodeId,characterId:cur.id})});
              return s;
            }
          }
          next.updatedAt = Math.max(Date.now(), cur.updatedAt + 1);
          return { characters: { ...s.characters, [next.id]: next } };
        }),
      select: (id) => set({ activeId: id }),
      addCharacter: (classId, proficiencies = [],setup) => {
        const preset = findClassPreset(classId);
        if (!preset) return false;
        const { ruleset } = get();
        const c = createCharacter(ruleset);
        configureClass(c, ruleset, [], preset.label);
        const { count, skills } = classProficiencies(preset.id, ruleset);
        if (proficiencies.length !== count || new Set(proficiencies).size !== count
          || !proficiencies.every((id) => skills.some((skill) => skill.id === id))) return false;
        for (const id of proficiencies) c.skills[id].proficient = true;
        setup?.(c);
        set((s) => ({ characters: { ...s.characters, [c.id]: c }, activeId: c.id, editMode: false }));
        return true;
      },
      importCharacter: (c) =>
        set((s) => {
          const copy = { ...c, id: s.characters[c.id] ? uid() : c.id, updatedAt: Date.now() };
          return { characters: { ...s.characters, [copy.id]: copy }, activeId: copy.id };
        }),
      deleteCharacter: (id) =>
        set((s) => {
          const rest = { ...s.characters };
          delete rest[id];
          const [next] = Object.keys(rest);
          // последний персонаж удалён — снова открывается создание персонажа
          return { characters: rest, activeId: s.activeId === id ? next ?? "" : s.activeId, editMode: !!next && s.editMode };
        }),
      setEditMode: (v) => set({ editMode: v }),
      setRollMode: (m) => set({ rollMode: m }),
      rest: () =>
        set((s) => {
          const c = s.characters[s.activeId];
          if (!c) return s;
          const next = applyRest(c, s.ruleset);
          next.updatedAt = Math.max(next.updatedAt, c.updatedAt + 1);
          return { characters: { ...s.characters, [c.id]: next } };
        }),
      doRoll: (label, notation, opts) => {
        const s = get();
        const c = opts?.character ?? s.characters[s.activeId];
        let n = notation;
        let suffix = "";
        if (opts?.check && s.rollMode !== "normal") {
          const die = s.ruleset.checkDie; // "1d20"
          const sides = die.split("d")[1];
          n = notation.replace(die, `2d${sides}k${s.rollMode === "adv" ? "h" : "l"}1`);
          suffix = s.rollMode === "adv" ? " (преимущество)" : " (помеха)";
        }
        try {
          const r = roll(n);
          const entry: RollLogEntry = {
            id: uid(),
            at: Date.now(),
            who: c?.name ?? "?",
            label: label + suffix,
            notation: n,
            total: r.total,
            breakdown: r.breakdown,
            natural: r.natural,
          };
          set({ rolls: [entry, ...s.rolls].slice(0, 100) });
          const type = opts?.pointCheck && c ? pointTypeForCheck(c, opts.pointCheck.attribute) : undefined;
          const pointCheck = opts?.pointCheck && c && type
            ? { ...opts.pointCheck, characterId: c.id, pointType: type }
            : undefined;
          rollHook?.(entry, pointCheck);
          return entry;
        } catch (e) {
          alert((e as Error).message);
          return null;
        }
      },
      addNote: (label, opts) => {
        const s = get();
        const entry: RollLogEntry = {
          id: uid(), at: Date.now(), who: opts?.who ?? s.characters[s.activeId]?.name ?? "?",
          label, notation: "", total: 0, breakdown: "", note: true,
        };
        set({ rolls: [entry, ...s.rolls].slice(0, 100) });
        rollHook?.(entry);
      },
      clearRolls: () => set({ rolls: [] }),
      mergeRolls: (entries) =>
        set((s) => {
          const ids = new Set(s.rolls.map((r) => r.id));
          const fresh = entries.filter((e) => !ids.has(e.id));
          if (!fresh.length) return s;
          return { rolls: [...fresh, ...s.rolls].sort((a, b) => b.at - a.at).slice(0, 100) };
        }),
    }),
    {
      name: "dnd-sheet",
      version: 1,
      // правила не сохраняем локально: они приходят из кода (а позже — от мастера)
      partialize: (s) => ({ characters: s.characters, activeId: s.activeId, rolls: s.rolls, rollMode: s.rollMode }),
    },
  ),
);

// анкеты могут прийти и мимо addCharacter (сеть, кэш кампании): активной должна быть существующая
useStore.subscribe((s) => {
  const [id] = Object.keys(s.characters);
  if (id && !s.characters[s.activeId]) useStore.setState({ activeId: id });
});

/**
 * В контексте лист показывает анкету кампании. Без контекста — локального персонажа.
 */
export const SheetContext = createContext<{ c: Character; table?: boolean; local?: boolean;locked?:boolean } | null>(null);

export function useActive(): { c: Character; sheet: ComputedSheet; rs: RuleSet; edit: boolean; readOnly: boolean; campaignSheet: boolean; items: Item[] } {
  const ctx = useContext(SheetContext);
  const own = useStore((s) => s.characters[s.activeId] ?? Object.values(s.characters)[0]);
  const baseRules = useStore((s) => s.ruleset);
  const editMode = useStore((s) => s.editMode);
  const c = ctx?.c ?? own ?? blank;
  const role = useNet((s) => s.role);
  const statusEntries = useNet((s) => s.statusLibrary);
  const localStatuses = useNet((s) => s.localLibraries.statuses);
  const rs = useMemo<RuleSet>(() => {
    const byId = new Map(statusEntries.map((status) => [status.id, status]));
    return { ...baseRules, libraryStatus: (id) => Object.hasOwn(localStatuses, id) ? localStatuses[id] ?? undefined :
      byId.get(id) ?? (!role && !statusEntries.length ? libraryStatus(id) : undefined) };
  }, [baseRules, localStatuses, role, statusEntries]);
  const bag = useNet((s) => ctx && !ctx.local ? undefined : personalBag(s, c.id));
  const items = useMemo(() => ctx && !ctx.local ? c.inventory : bag ?? arrangeInventory(c.inventory ?? [], c.stash).placed, [c, ctx, bag]);
  const sheet = useMemo(() => computeSheet(c, rs, items), [c, rs, items]);
  const readOnly = !!ctx?.locked||!!ctx && !ctx.local && role !== "gm";
  return { c, sheet, rs, edit: ctx?.table ? false : ctx ? !readOnly : editMode, readOnly, campaignSheet: !!ctx && !ctx.local, items };
}

/** Изменение выбранной анкеты кампании или активной локальной анкеты. */
export function useUpdate(): State["update"] {
  const ctx = useContext(SheetContext);
  const update = useStore((s) => s.update);
  return ctx?.local ? (fn) => update(fn, ctx.c.id) : ctx ? (fn) => updateGmCharacter(ctx.c.id, fn) : update;
}

/** Запись в журнал от имени показанного персонажа. */
export function useNote(): State["addNote"] {
  const ctx = useContext(SheetContext);
  const addNote = useStore((s) => s.addNote);
  return ctx ? (label, o) => addNote(label, { ...o, who: ctx.c.name }) : addNote;
}

/** Бросок от имени показанного персонажа. */
export function useRoll(): State["doRoll"] {
  const ctx = useContext(SheetContext);
  const doRoll = useStore((s) => s.doRoll);
  return ctx ? (label, n, o) => doRoll(label, n, { ...o, character: ctx.c }) : doRoll;
}
