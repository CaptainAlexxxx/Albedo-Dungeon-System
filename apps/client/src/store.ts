import { createContext, useContext, useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  applyRest,
  computeSheet,
  createCharacter,
  defaultRuleset,
  roll,
  sampleCharacter,
  uid,
  type Character,
  type ComputedSheet,
  type RollLogEntry,
  type RuleSet,
} from "@dnd/engine";

export type RollMode = "normal" | "adv" | "dis";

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
  doRoll: (label: string, notation: string, opts?: { check?: boolean; who?: string }) => RollLogEntry | null;
  /** добавить броски, пришедшие с сервера (без дублей) */
  mergeRolls: (entries: RollLogEntry[]) => void;
  clearRolls: () => void;
}

/** Вызывается после каждого локального броска (сетевой слой отправляет его мастеру). */
let rollHook: ((e: RollLogEntry) => void) | null = null;
export function setRollHook(fn: ((e: RollLogEntry) => void) | null) {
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
          next.updatedAt = Date.now();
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
          return c ? { characters: { ...s.characters, [c.id]: applyRest(c, s.ruleset) } } : s;
        }),
      doRoll: (label, notation, opts) => {
        const s = get();
        const c = s.characters[s.activeId];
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
            who: opts?.who ?? c?.name ?? "?",
            label: label + suffix,
            notation: n,
            total: r.total,
            breakdown: r.breakdown,
            natural: r.natural,
          };
          set({ rolls: [entry, ...s.rolls].slice(0, 100) });
          rollHook?.(entry);
          return entry;
        } catch (e) {
          alert((e as Error).message);
          return null;
        }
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
 * Если лист обёрнут в SheetContext — показываем переданного персонажа только для чтения
 * (так мастер смотрит анкеты игроков). Иначе — активный персонаж из локального хранилища.
 */
export const SheetContext = createContext<{ c: Character } | null>(null);

export function useActive(): { c: Character; sheet: ComputedSheet; rs: RuleSet; edit: boolean; readOnly: boolean } {
  const ctx = useContext(SheetContext);
  const own = useStore((s) => s.characters[s.activeId] ?? Object.values(s.characters)[0]);
  const rs = useStore((s) => s.ruleset);
  const editMode = useStore((s) => s.editMode);
  const c = ctx?.c ?? own;
  const sheet = useMemo(() => computeSheet(c, rs), [c, rs]);
  return { c, sheet, rs, edit: ctx ? false : editMode, readOnly: !!ctx };
}

const noop = () => {};

/** Изменение персонажа; в режиме просмотра чужой анкеты ничего не делает. */
export function useUpdate(): State["update"] {
  const ctx = useContext(SheetContext);
  const update = useStore((s) => s.update);
  return ctx ? noop : update;
}

/** Бросок от имени показанного персонажа. */
export function useRoll(): State["doRoll"] {
  const ctx = useContext(SheetContext);
  const doRoll = useStore((s) => s.doRoll);
  return ctx ? (label, n, o) => doRoll(label, n, { ...o, who: ctx.c.name }) : doRoll;
}
