import { useEffect, useMemo, useState } from "react";
import {
  LORE_KINDS, MOON_PHASES, applyRace, birthSignDef, candleReady, raceInSync, rebirthsLeft, type MoonPhase,
  type Character, type Country, type LoreEntry, type LoreKind, type Race,
} from "@dnd/engine";
import { useNet } from "../net";
import { useActive, useStore, useUpdate } from "../store";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";
import { SIGN_ICON, raceIcon } from "./birthIcons";
import { CountryForm, DeityForm, Plate, RaceForm } from "./LoreForms";
import "./lore.css";

export const LORE_ICON: Record<LoreKind, GameIconName> = { race: "dna2", country: "castle", deity: "sun-priest" };
const ORIGIN_KEY = { race: "raceId", country: "countryId", deity: "deityId" } as const;

export function useLore() {
  const lore = useNet((s) => s.lore);
  const local = useNet((s) => s.localLore);
  return useMemo(() => {
    if (!Object.keys(local).length) return lore;
    const entries = new Map(lore.map((entry) => [entry.id, entry]));
    for (const [id, entry] of Object.entries(local)) {
      if (entry) entries.set(id, entry);
      else entries.delete(id);
    }
    return [...entries.values()];
  }, [lore, local]);
}

/** Окно для чтения записи из редакторов: те же формы, только для просмотра. */
export function LoreReader({ entry, onClose }: { entry: LoreEntry; onClose: () => void }) {
  const lore = useLore();
  const races = lore.filter((e): e is Race => e.kind === "race");
  const noop = () => {};
  const plate = (meters: React.ReactNode) => (
    <Plate entry={entry} change={noop} readOnly icon={LORE_ICON[entry.kind]} imageLabel={entry.name} namePlaceholder="" meters={meters}
      style={entry.kind === "country" ? ({ "--lore-tint": (entry as Country).color } as React.CSSProperties) : undefined}
      meta={<span>{LORE_KINDS[entry.kind].one}</span>} />
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="lore-reader lore-editor" role="dialog" aria-modal="true" aria-label={entry.name} onClick={(e) => e.stopPropagation()}>
        <div className="lore-actions">
          <span className="muted small">{LORE_KINDS[entry.kind].one}: только чтение</span>
          <span className="spacer" />
          <button className="btn" onClick={onClose} autoFocus>Закрыть</button>
        </div>
        {entry.kind === "race" && <RaceForm entry={entry} change={noop} readOnly plate={plate} />}
        {entry.kind === "country" && <CountryForm entry={entry} change={noop} readOnly plate={plate} races={races} />}
        {entry.kind === "deity" && <DeityForm entry={entry} change={noop} readOnly plate={plate} />}
      </div>
    </div>
  );
}

/** Баффы и дебаффы расы для сводки. */
function raceSummary(c: Character, rs: ReturnType<typeof useActive>["rs"]): { label: string; value: number }[] {
  const r = c.origin?.race;
  if (!r) return [];
  const name = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? id;
  return [
    ...Object.entries(r.stats).map(([id, value]) => ({ label: name(rs.attributes, id), value })),
    ...Object.entries(r.skills).map(([id, value]) => ({ label: name(rs.skills, id), value })),
    { label: "Макс. HP", value: r.base.hp },
    { label: "Макс. мана", value: r.base.mp },
    { label: "Скорость", value: r.base.speed },
    { label: "Грузоподъёмность", value: r.base.carry },
  ].filter((x) => x.value);
}

/** Знак рождения: выбран при создании, в листе меняется только время суток у Луны. */
function SignRow() {
  const { c, readOnly } = useActive();
  const update = useUpdate();
  const def = birthSignDef(c);
  if (!def) return null;
  const phase = c.birthSign?.phase ?? "day";
  const lives = rebirthsLeft(c);
  return (
    <div className="origin-sign">
      <span className="origin-thumb"><GameIcon name={SIGN_ICON[def.id]} className="origin-thumb-icon" /></span>
      <div className="origin-sign-body">
        <b>Знак «{def.name}»</b>
        <span className="small">{def.text}</span>
        {def.id === "sun" && <span className="muted small">{lives ? `Осталось перерождений: ${lives}` : "Последняя жизнь"}</span>}
        {def.id === "candle" && <span className="muted small">{candleReady(c) ? "Свеча горит" : "Свеча потрачена до отдыха"}</span>}
        {def.id === "moon" && (
          <div className="segmented segmented-inline" role="group" aria-label="Время суток">
            {(Object.keys(MOON_PHASES) as MoonPhase[]).map((id) => (
              <button key={id} type="button" disabled={readOnly} aria-pressed={phase === id} className={phase === id ? "active" : ""}
                onClick={() => update((ch) => { if (ch.birthSign) ch.birthSign = { ...ch.birthSign, phase: id }; })}>
                {MOON_PHASES[id]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Выбор расы и божества в листе. */
export function OriginPanel() {
  const { c, edit, rs } = useActive();
  const update = useUpdate();
  const lore = useLore();
  const status = useNet((s) => s.status);
  const [reading, setReading] = useState<LoreEntry | null>(null);
  const kinds: LoreKind[] = ["race", "deity"];
  const raceAbilities = c.abilities.filter((a) => a.raceId);

  const pick = (kind: LoreKind, id: string) => update((ch) => {
    if (kind === "race") applyRace(ch, lore.find((e): e is Race => e.kind === "race" && e.id === id));
    else ch.origin = { ...ch.origin, [ORIGIN_KEY[kind]]: id || undefined };
  });

  return (
    <div className="card origin-panel">
      <h4>Происхождение</h4>
      {status !== "online" && lore.length === 0 && (
        <p className="muted small">Подключись к кампании, чтобы выбрать расу и божество.</p>
      )}
      <div className="origin-rows">
        {kinds.map((kind) => {
          const id = c.origin?.[ORIGIN_KEY[kind]];
          const options = lore.filter((e) => e.kind === kind);
          const chosen = options.find((e) => e.id === id);
          const fallback = kind === "race" ? c.origin?.race?.name || c.personality.race : "";
          return (
            <div key={kind} className="origin-row">
              <span className="origin-thumb">
                {chosen?.image ? <img src={chosen.image} alt="" /> : <GameIcon name={kind === "race" && id ? raceIcon(id) : LORE_ICON[kind]} className="origin-thumb-icon" />}
              </span>
              <span className="origin-label muted small">{LORE_KINDS[kind].one}</span>
              {edit ? (
                <select className="origin-select" value={id ?? ""} aria-label={LORE_KINDS[kind].one} onChange={(e) => pick(kind, e.target.value)}>
                  <option value="">{options.length ? "Не выбрано" : "Нет записей"}</option>
                  {id && !chosen && <option value={id}>{fallback || "Запись недоступна"}</option>}
                  {options.map((e) => <option key={e.id} value={e.id}>{e.name || "Без названия"}</option>)}
                </select>
              ) : (
                <b className="origin-name">{chosen?.name || fallback || <span className="muted">Не выбрано</span>}</b>
              )}
              <button className="btn" disabled={!chosen} onClick={() => chosen && setReading(chosen)}>Описание</button>
            </div>
          );
        })}
      </div>
      <SignRow />
      {c.origin?.race && (
        <div className="origin-race">
          <span className="muted small">От расы «{c.origin.race.name}»</span>
          <ul className="origin-mods">
            {raceSummary(c, rs).map((m) => (
              <li key={m.label} className={"origin-mod " + (m.value > 0 ? "is-buff" : "is-debuff")}>
                <span>{m.label}</span>
                <b className="lore-num">{m.value > 0 ? `+${m.value}` : `−${-m.value}`}</b>
              </li>
            ))}
            {raceAbilities.map((a) => (
              <li key={a.id} className="origin-mod is-ability">
                <GameIcon name="spell-book" className="btn-icon" />
                <span>{a.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {reading && <LoreReader entry={reading} onClose={() => setReading(null)} />}
    </div>
  );
}

/**
 * Держит расу в своих анкетах актуальной: мастер поменял расу в редакторе —
 * бонусы и способности в листе обновятся сами. Локальная версия действует и без связи.
 */
export function useOriginSync() {
  const lore = useLore();
  const role = useNet((s) => s.role);
  useEffect(() => {
    if (role === "gm") return;
    const { characters } = useStore.getState();
    const changed: Record<string, Character> = {};
    for (const c of Object.values(characters)) {
      const id = c.origin?.raceId;
      if (!id) continue;
      const race = lore.find((e): e is Race => e.kind === "race" && e.id === id);
      if (!race || raceInSync(c, race)) continue;
      const next = structuredClone(c);
      applyRace(next, race);
      next.updatedAt = Math.max(Date.now(), c.updatedAt + 1);
      changed[c.id] = next;
    }
    if (Object.keys(changed).length) useStore.setState((s) => ({ characters: { ...s.characters, ...changed } }));
  }, [lore, role]);
}

