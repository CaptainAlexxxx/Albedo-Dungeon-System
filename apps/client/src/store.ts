import { createContext, useContext, useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  applyRest,
  abilityPointType,
  arrangeInventory,
  computeSheet,
  createCharacter,
  defaultRuleset,
  roll,
  sampleCharacter,
  uid,
  type Character,
  type ClientMessage,
  type ComputedSheet,
  type Item,
  type PointCheck,
  type RollLogEntry,
  type RuleSet,
} from "@dnd/engine";
import { updateGmCharacter, useNet } from "./net";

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

  update: (fn: (c: Character) => void) => void;
  select: (id: string) => void;
  addCharacter: () => void;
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

const first = sampleCharacter(defaultRuleset);

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      ruleset: defaultRuleset,
      characters: { [first.id]: first },
      activeId: first.id,
      editMode: false,
      rollMode: "normal",
      rolls: [],

      update: (fn) =>
        set((s) => {
          const cur = s.characters[s.activeId];
          if (!cur) return s;
          const next = structuredClone(cur);
          fn(next);
          next.updatedAt = Math.max(Date.now(), cur.updatedAt + 1);
          return { characters: { ...s.characters, [next.id]: next } };
        }),
      select: (id) => set({ activeId: id }),
      addCharacter: () =>
        set((s) => {
          const c = createCharacter(s.ruleset);
          return { characters: { ...s.characters, [c.id]: c }, activeId: c.id, editMode: true };
        }),
      importCharacter: (c) =>
        set((s) => {
          const copy = { ...c, id: s.characters[c.id] ? uid() : c.id, updatedAt: Date.now() };
          return { characters: { ...s.characters, [copy.id]: copy }, activeId: copy.id };
        }),
      deleteCharacter: (id) =>
        set((s) => {
          const rest = { ...s.characters };
          delete rest[id];
          if (Object.keys(rest).length === 0) {
            const c = createCharacter(s.ruleset);
            rest[c.id] = c;
          }
          return { characters: rest, activeId: s.activeId === id ? Object.keys(rest)[0] : s.activeId };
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
          const pointCheck = opts?.pointCheck && c
            ? { ...opts.pointCheck, characterId: c.id, pointType: abilityPointType(c) }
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

/**
 * В контексте лист показывает анкету кампании. Без контекста — локального персонажа.
 */
export const SheetContext = createContext<{ c: Character } | null>(null);

export function useActive(): { c: Character; sheet: ComputedSheet; rs: RuleSet; edit: boolean; readOnly: boolean; campaignSheet: boolean; items: Item[] } {
  const ctx = useContext(SheetContext);
  const own = useStore((s) => s.characters[s.activeId] ?? Object.values(s.characters)[0]);
  const rs = useStore((s) => s.ruleset);
  const editMode = useStore((s) => s.editMode);
  const c = ctx?.c ?? own;
  const role = useNet((s) => s.role);
  const bag = useNet((s) => !ctx && s.inventory && Object.hasOwn(s.inventory.bags, c.id) ? s.inventory.bags[c.id] : undefined);
  const items = useMemo(() => ctx ? c.inventory : bag ?? arrangeInventory(c.inventory ?? [], c.stash).placed, [c, ctx, bag]);
  const sheet = useMemo(() => computeSheet(c, rs, items), [c, rs, items]);
  const readOnly = !!ctx && role !== "gm";
  return { c, sheet, rs, edit: ctx ? !readOnly : editMode, readOnly, campaignSheet: !!ctx, items };
}

/** Изменение выбранной анкеты кампании или активной локальной анкеты. */
export function useUpdate(): State["update"] {
  const ctx = useContext(SheetContext);
  const update = useStore((s) => s.update);
  return ctx ? (fn) => updateGmCharacter(ctx.c.id, fn) : update;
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
