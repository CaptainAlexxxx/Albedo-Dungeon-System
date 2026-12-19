import { useMemo, useState } from "react";
import {
  ABILITY_POINTS, CLASS_PRESETS, hasLibrarySkill, newLibrarySkill, SKILL_CATEGORIES, skillCategory, takeLibrarySkill,
  SRD_2024_SKILLS, srd2024Action, srd2024Skill, type LibrarySkill, type SkillCategory, type SrdKind, type SrdSkill,
} from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { deleteLibraryEntry, saveLibraryEntry, useNet } from "../net";
import { useActive, useUpdate } from "../store";
import { AbilityEditor, Chips, EffectPills, type ActionData } from "./ActionCard";
import { GameIcon } from "./GameIcon";
import { isGameIcon, LibraryDialog, useLibrary } from "./LibraryDialog";

const NO_SOURCE = { attackBonus: 0, dice: "" };

const CATEGORY_ICONS: Record<SkillCategory, GameIconName> = {
  attack: "crossed-slashes",
  support: "healing",
  control: "manacles",
  summon: "wolf-head",
  utility: "rune-stone",
};
const CATEGORIES = (Object.keys(SKILL_CATEGORIES) as SkillCategory[]).map((id) => ({ id, label: SKILL_CATEGORIES[id], icon: CATEGORY_ICONS[id] }));

/** Иконки, из которых мастер выбирает облик навыка. */
const SKILL_ICONS: GameIconName[] = [
  "fireball", "burning-embers", "ice-bolt", "frozen-orb", "lightning-arc", "tornado", "water-splash", "earth-crack",
  "sword-slice", "crossed-slashes", "arrow-flights", "mighty-force", "healing", "angel-wings", "sun", "aura",
  "magic-shield", "shield-reflect", "poison-bottle", "poison-gas", "skull-crossed-bones", "ghost", "psychic-waves", "vortex",
  "magic-portal", "teleport", "crystal-ball", "fairy-wand", "rune-stone", "totem", "wolf-head", "raven",
];

const skillIcon = (s: LibrarySkill): GameIconName => (isGameIcon(s.icon) ? s.icon : CATEGORY_ICONS[skillCategory(s)]);

const SRD_KINDS: Record<SrdKind, string> = {
  spell: "Заклинания", class: "Классовые способности", species: "Расовые особенности", feat: "Черты", monster: "Способности существ",
};
const className = (id: string) => CLASS_PRESETS.find((entry) => entry.id === id)?.label ?? id;

export function SrdSkillDetails({ skill }: { skill: SrdSkill }) {
  const { srd } = skill;
  const details = [skill.group, skill.section, skill.school, srd.kind === "spell" ? srd.classes?.map(className).join(", ") : ""]
    .filter(Boolean).join(" · ");
  return details ? <p className="small">{details}</p> : null;
}

/** manage — библиотека открыта из панели мастера, без листа: навыки только создаются и правятся. */
export function SkillLibrary({ onClose, manage = false }: { onClose: () => void; manage?: boolean }) {
  const { c, readOnly, sheet } = useActive();
  const update = useUpdate();
  const library = useLibrary("skills");
  const [kind, setKind] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [level, setLevel] = useState("");
  const entries = useMemo(() => [...library.filter((entry) => !srd2024Skill(entry.id)), ...SRD_2024_SKILLS], [library]);
  const local = useNet((s) => s.role !== "gm");
  const points = sheet.abilityPointType;
  const owned = useMemo(() => new Set(manage ? [] : c.abilities.flatMap((a) => (a.libraryId ? [a.libraryId] : []))), [c.abilities, manage]);
  const canUse = !manage && !readOnly;

  return (
    <LibraryDialog<LibrarySkill>
      title="Библиотека навыков" crest="book-cover" countForms={["навык", "навыка", "навыков"]}
      entries={entries} categories={CATEGORIES} categoryOf={skillCategory} iconOf={skillIcon} iconChoices={SKILL_ICONS}
      pageSize={72}
      canEditEntry={(s) => !srd2024Skill(s.id)}
      filters={<>
        <select aria-label="Источник навыка" value={kind} onChange={(e) => {
          setKind(e.target.value); setClassFilter(""); setLevel("");
        }}>
          <option value="">Все источники</option>
          <option value="custom">Навыки кампании и локальные</option>
          {Object.entries(SRD_KINDS).map(([id, label]) => <option key={id} value={id}>{label} · D&D 2024</option>)}
        </select>
        {(kind === "spell" || kind === "class") && <select aria-label="Класс" value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
          <option value="">Все классы</option>
          {CLASS_PRESETS.filter(({ id }) => id !== "Artificer").map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>}
        {kind === "spell" && <select aria-label="Уровень заклинания" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">Все уровни</option>
          <option value="0">Заговоры</option>
          {Array.from({ length: 9 }, (_, i) => <option key={i} value={i + 1}>{i + 1} уровень</option>)}
        </select>}
      </>}
      matches={(s) => {
        const meta = srd2024Skill(s.id)?.srd;
        return (!kind || (meta?.kind ?? "custom") === kind) &&
          (!classFilter || !!meta?.classes?.includes(classFilter)) && (!level || meta?.level === Number(level));
      }}
      searchText={(s) => {
        const meta = srd2024Skill(s.id)?.srd;
        return meta && [meta.name, meta.group, meta.classes?.map(className).join(" ")].filter(Boolean).join(" ");
      }}
      sheetName={manage ? undefined : c.name}
      owned={owned} ownedLabel="В листе"
      subtitle={(s) => {
        const builtin = srd2024Skill(s.id);
        if (builtin) {
          const { kind, level } = builtin.srd;
          const levelLabel = kind === "spell" && level === 0 ? "заговор" : level ? `уровень ${level}` : "";
          return [SRD_KINDS[kind], levelLabel].filter(Boolean).join(" · ");
        }
        return <>{SKILL_CATEGORIES[skillCategory(s)]}
          {s.mp > 0 && <>, {s.mp} {points} ({ABILITY_POINTS[points].name.toLowerCase()})</>}
        </>;
      }}
      tileLabel={(s) => srd2024Skill(s.id)?.group || SKILL_CATEGORIES[skillCategory(s)]}
      tileMeta={(s) => {
        const builtin = srd2024Skill(s.id);
        const costType = builtin ? srd2024Action(builtin, s, c, sheet).resourceType ?? points : points;
        return (s.mp ?? 0) > 0 ? <span className="lib-tile-cost">{s.mp} {costType}</span> : null;
      }}
      details={(s) => {
        const builtin = srd2024Skill(s.id);
        const a = builtin ? srd2024Action(builtin, s, c, sheet) : s;
        return <>
          {builtin && <SrdSkillDetails skill={builtin} />}
          <EffectPills a={a} />
          {a.summon
            ? <p className="muted small">{a.summon.kind === "object" ? "Ставит объект" : "Призывает фамильяра"} «{a.summon.name}», {a.summon.hp} HP</p>
            : <Chips a={a} source={NO_SOURCE} />}
        </>;
      }}
      use={canUse ? (s, has) => has ? (
        <button type="button" className="btn lib-btn-drop"
          onClick={() => update((ch) => void (ch.abilities = ch.abilities.filter((a) => a.libraryId !== s.id)))}>
          Убрать из листа
        </button>
      ) : (
        <button type="button" className="btn lib-btn-primary" onClick={() => update((ch) => {
          if (hasLibrarySkill(ch, s.id)) return;
          const { srd: _srd, automation: _automation, group: _group, section: _section, school: _school, ...skill } = s as Partial<SrdSkill> & LibrarySkill;
          takeLibrarySkill(ch, skill);
        })}>
          <GameIcon className="btn-icon" name="spell-book" /> Взять в лист
        </button>
      ) : null}
      editor={(draft, change) => (
        <AbilityEditor a={draft as ActionData} source={NO_SOURCE} onChange={(fn) => change((d) => fn(d as ActionData))} />
      )}
      descriptionLabel="Описание для библиотеки" descriptionPlaceholder="Что видят и чувствуют на поле боя"
      newEntry={newLibrarySkill} newLabel="Новый навык"
      emptyText={{
        online: "Мастер ещё не добавил навыков в библиотеку.",
        offline: "Библиотека пуста. Подключись к кампании, и мастер пришлёт свои навыки.",
      }}
      hintText={{
        gm: "Выбери навык, чтобы изучить, изменить или выдать его персонажу. Новый навык создаётся первой плиткой.",
        player: "Выбери навык, чтобы прочитать его и взять в лист.",
      }}
      removeConfirm={(s) => `Убрать «${s.name}» из библиотеки? У персонажей, которые его взяли, навык останется.`}
      onSave={(s) => saveLibraryEntry("skills", s, local)}
      onRemove={(s) => deleteLibraryEntry("skills", s.id, local)}
      onClose={onClose}
    />
  );
}
