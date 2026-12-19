import { useState, type CSSProperties, type ReactNode } from "react";
import {
  BLESSING_LIMIT, BLESSING_SLOTS, COUNTRY_BEATS, COUNTRY_SIZE_ROLLS, COUNTRY_STAT_LIMIT, COUNTRY_STATS, DEITY_HINTS, DNA_CATALOG,
  ACTION_DEFAULTS, RACE_BASE, RACE_POINTS, RACE_STAT_LIMIT, blessingBudget, normalizeAction, countryBalance, newLoreId, raceBudget, traitCost,
  type BlessingSlot, type Country, type CountryStat, type Deity, type DnaEntry, type LoreEntry, type Race, type RaceBaseKey,
} from "@dnd/engine";
import { NumInput } from "./common";
import { ActionCard, type ActionData } from "./ActionCard";
import { useStore } from "../store";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";
import {
  BalanceMeter, Bipolar, BudgetMeter, ImageSlot, LoreField, LoreSection, LoreTabs, StatRow, Stepper, TagList,
} from "./loreWidgets";

export type Change<T> = (fn: (draft: T) => T) => void;
interface FormProps<T> { entry: T; change: Change<T>; readOnly: boolean; plate: (meters: ReactNode) => ReactNode }

/** Общая шапка редактора: картинка, имя, автор, шкалы бюджета. */
export function Plate(props: {
  entry: LoreEntry; change: Change<LoreEntry>; readOnly: boolean; icon: GameIconName; imageLabel: string;
  meters: ReactNode; meta: ReactNode; extra?: ReactNode; style?: CSSProperties; namePlaceholder: string;
}) {
  const { entry, change, readOnly } = props;
  return (
    <header className="lore-plate" style={props.style}>
      <ImageSlot className="lore-plate-art" value={entry.image} label={props.imageLabel} readOnly={readOnly} fallback={props.icon}
        onChange={(image) => change((e) => ({ ...e, image }))} />
      <div className="lore-plate-main">
        {readOnly ? <h2 className="lore-name">{entry.name || "Без названия"}</h2> : (
          <input className="lore-name lore-name-input" value={entry.name} placeholder={props.namePlaceholder} aria-label="Название"
            onChange={(ev) => change((e) => ({ ...e, name: ev.target.value }))} />
        )}
        <div className="lore-plate-meta muted small">{props.meta}</div>
        {props.extra}
      </div>
      <div className="lore-plate-meters">{props.meters}</div>
    </header>
  );
}

// ---------- раса ----------

const RACE_TABS = { look: "Облик", culture: "Культура", mechanics: "Характеристики", dna: "Магазин ДНК", abilities: "Способности", lore: "Особенности" } as const;

export function RaceForm({ entry: r, change, readOnly, plate }: FormProps<Race>) {
  const [tab, setTab] = useState<keyof typeof RACE_TABS>("look");
  const b = raceBudget(r);
  const set = <K extends keyof Race>(key: K) => (v: Race[K]) => change((x) => ({ ...x, [key]: v }));
  const f = (key: keyof Race, label: string, opts: { long?: boolean; placeholder?: string } = {}) => (
    <LoreField label={label} value={String(r[key] ?? "")} onChange={set(key) as (v: string) => void} readOnly={readOnly} {...opts} />
  );
  const meters = (
    <>
      <BudgetMeter label="Расовые очки" spent={b.spent} total={RACE_POINTS} />
      <BudgetMeter label="Очки характеристик" spent={b.statSpent} total={b.statPoints}
        note={b.statPoints === 0 && b.statSpent === 0 ? <span className="muted">покупаются в магазине ДНК</span> : undefined} />
    </>
  );

  return (
    <>
      {plate(meters)}
      <LoreTabs tabs={RACE_TABS} value={tab} onChange={setTab} />
      <div className="lore-body">
        {tab === "look" && (
          <>
            <LoreSection title="Имена и возраст">
              <div className="lore-grid">
                {f("names", "Примеры имён", { long: true, placeholder: "Каждое имя с полом в скобках: Арин (м), Сола (ж)" })}
                {f("ageAdult", "Совершеннолетие")}
                {f("ageMax", "Предел жизни")}
                {f("aging", "Визуальное старение")}
              </div>
            </LoreSection>
            <LoreSection title="Тело">
              <div className="lore-grid">
                {f("height", "Рост, см", { placeholder: "150–220" })}
                {f("weight", "Вес, кг", { placeholder: "50–120" })}
                {f("sexes", "Полы и их соотношение", { placeholder: "М/Ж, 60% мужчин" })}
                {f("skin", "Окрас тела")}
                {f("hair", "Окрас волос")}
                {f("eyes", "Цвет глаз")}
                {f("subtypes", "Подвиды", { long: true, placeholder: "Необязательно" })}
              </div>
            </LoreSection>
          </>
        )}
        {tab === "culture" && (
          <>
            <LoreSection title="Общество">
              <div className="lore-grid">
                {f("population", "Численность")}
                {f("magicShare", "Доля магов, %")}
                {f("element", "Доминирующая стихия")}
                {f("dominantSex", "Доминирующий пол")}
                {f("diet", "Питание")}
                {f("eating", "Как едят")}
                {f("climate", "Предпочитаемый климат")}
                {f("speech", "Особенности речи", { long: true, placeholder: "Обращения, приставки, слова-паразиты" })}
              </div>
            </LoreSection>
            <LoreSection title="Вера и обычаи">
              <div className="lore-grid">
                {f("adulthood", "Чем отмечено совершеннолетие", { long: true })}
                {f("codex", "Кодекс", { long: true })}
                {f("religion", "Религиозные отличия", { long: true })}
                {f("attitudeFaiths", "Отношение к другим стихиям и религиям", { long: true })}
                {f("attitudeRaces", "Отношение к другим расам", { long: true })}
              </div>
            </LoreSection>
          </>
        )}
        {tab === "mechanics" && <RaceMechanics r={r} change={change} readOnly={readOnly} />}
        {tab === "dna" && <DnaShop r={r} change={change} readOnly={readOnly} />}
        {tab === "abilities" && <RaceAbilities r={r} change={change} readOnly={readOnly} />}
        {tab === "lore" && (
          <LoreSection title="Особенности расы">
            {f("description", "Происхождение, обычаи, органы, всё, что не влезло в поля", { long: true })}
          </LoreSection>
        )}
      </div>
    </>
  );
}

const POOL_HINT: Record<RaceBaseKey, string> = {
  hp: "прибавка к максимуму HP", mp: "прибавка к максимуму маны", speed: "прибавка к скорости", carry: "прибавка к грузоподъёмности, кг",
};

function RaceMechanics({ r, change, readOnly }: { r: Race; change: Change<Race>; readOnly: boolean }) {
  const b = raceBudget(r);
  const rs = useStore((s) => s.ruleset);
  const used = new Set(r.extraSkills.map((x) => x.skillId));
  const free = rs.skills.find((x) => !used.has(x.id));
  const skillName = (id: string) => rs.skills.find((x) => x.id === id)?.name ?? id;
  return (
    <>
      <LoreSection title="Базовые запасы" aside={<span className="muted small">каждое очко стоит 1 расовое очко и прибавляется в лист</span>}>
        <div className="lore-pools">
          {(Object.keys(RACE_BASE) as RaceBaseKey[]).map((k) => (
            <div key={k} className="lore-pool">
              <span className="lore-pool-label">{RACE_BASE[k].label}</span>
              <span className="lore-pool-total lore-num">+{r.base[k]} <span className="muted small">{RACE_BASE[k].unit}</span></span>
              {!readOnly && (
                <Stepper value={r.base[k]} min={1} max={99} label={RACE_BASE[k].label}
                  onChange={(v) => change((x) => ({ ...x, base: { ...x.base, [k]: v } }))} />
              )}
              <span className="muted small">{POOL_HINT[k]}</span>
            </div>
          ))}
        </div>
      </LoreSection>
      <LoreSection title="Характеристики" aside={<span className="muted small">от −{RACE_STAT_LIMIT} до +{RACE_STAT_LIMIT}; минус в одной даёт очко в другую</span>}>
        <div className="lore-stats">
          {rs.attributes.map((attr) => (
            <StatRow key={attr.id} name={attr.name} value={r.stats[attr.id] ?? 0} limit={RACE_STAT_LIMIT} readOnly={readOnly}
              onChange={(v) => change((x) => ({ ...x, stats: { ...x.stats, [attr.id]: v } }))} />
          ))}
        </div>
      </LoreSection>
      <LoreSection title="Бонусы к навыкам" aside={
        <span className={"small " + (b.extraSpent > b.extraPoints ? "lore-error" : "muted")}>
          распределено {b.extraSpent} из {b.extraPoints}
        </span>
      }>
        {r.extraSkills.length === 0 && <p className="muted lore-empty-line">Например, +2 к Обману. Очки покупаются в магазине ДНК.</p>}
        <ul className="lore-rows">
          {r.extraSkills.map((sk) => (
            <li key={sk.id} className="lore-row">
              {readOnly ? <span className="lore-row-name">{skillName(sk.skillId)}</span> : (
                <select className="lore-row-name" value={sk.skillId} aria-label="Навык"
                  onChange={(e) => change((x) => ({ ...x, extraSkills: x.extraSkills.map((y) => y.id === sk.id ? { ...y, skillId: e.target.value } : y) }))}>
                  {rs.attributes.map((attr) => (
                    <optgroup key={attr.id} label={attr.name}>
                      {rs.skills.filter((x) => x.attribute === attr.id).map((x) => (
                        <option key={x.id} value={x.id} disabled={used.has(x.id) && x.id !== sk.skillId}>{x.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
              <Stepper value={sk.value} min={-10} max={10} signed readOnly={readOnly} label={skillName(sk.skillId)}
                onChange={(v) => change((x) => ({ ...x, extraSkills: x.extraSkills.map((y) => y.id === sk.id ? { ...y, value: v } : y) }))} />
              {!readOnly && <RemoveBtn label={skillName(sk.skillId)} onClick={() => change((x) => ({ ...x, extraSkills: x.extraSkills.filter((y) => y.id !== sk.id) }))} />}
            </li>
          ))}
        </ul>
        {!readOnly && free && (
          <button type="button" className="btn add-btn" onClick={() => change((x) => ({ ...x, extraSkills: [...x.extraSkills, { id: newLoreId(), skillId: free.id, value: 1 }] }))}>
            Добавить бонус к навыку
          </button>
        )}
      </LoreSection>
    </>
  );
}

function RemoveBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost lore-remove" aria-label={`Убрать: ${label || "строку"}`} onClick={onClick}>
      <GameIcon name="trash-can" className="btn-icon" />
    </button>
  );
}

const costText = (n: number) => (n > 0 ? `${n}` : n < 0 ? `+${-n}` : "0");
const costClass = (n: number) => "lore-cost" + (n < 0 ? " is-refund" : n === 0 ? " is-free" : "");

function DnaShop({ r, change, readOnly }: { r: Race; change: Change<Race>; readOnly: boolean }) {
  const [query, setQuery] = useState("");
  const [custom, setCustom] = useState({ name: "", cost: 1 });
  const taken = new Set(r.traits.map((t) => t.catalogId));
  const q = query.trim().toLowerCase();
  const take = (d: DnaEntry) => change((x) => {
    const same = x.traits.find((t) => t.catalogId === d.id);
    if (same && d.stack && !d.note) return { ...x, traits: x.traits.map((t) => t === same ? { ...t, count: (t.count ?? 1) + 1 } : t) };
    return { ...x, traits: [...x.traits, { id: newLoreId(), catalogId: d.id, name: d.name, cost: d.cost }] };
  });
  const groups: [DnaEntry["group"], string][] = [["base", "Базовые"], ["visual", "Внешность"]];

  return (
    <div className="lore-dna">
      <LoreSection title="Выбрано" aside={<span className="muted small">минус в цене возвращает очки</span>}>
        {r.traits.length === 0 && <p className="muted lore-empty-line">Пока ничего. Слабости возвращают очки, их можно потратить на сильные стороны.</p>}
        <ul className="lore-rows">
          {r.traits.map((t) => {
            const d = DNA_CATALOG.find((x) => x.id === t.catalogId);
            const count = t.count ?? 1;
            return (
              <li key={t.id} className="lore-row">
                <span className={costClass(traitCost(t))}>{costText(traitCost(t))}</span>
                <span className="lore-row-name">{t.name}</span>
                {d?.note && (readOnly ? <span className="muted">{t.note}</span> : (
                  <input className="text-input lore-row-note" value={t.note ?? ""} placeholder={d.note} aria-label={d.note}
                    onChange={(e) => change((x) => ({ ...x, traits: x.traits.map((y) => y.id === t.id ? { ...y, note: e.target.value } : y) }))} />
                ))}
                {d?.stack && !d.note && (
                  <Stepper value={count} min={1} max={20} readOnly={readOnly} label={t.name}
                    onChange={(v) => change((x) => ({ ...x, traits: x.traits.map((y) => y.id === t.id ? { ...y, count: v } : y) }))} />
                )}
                {!readOnly && <RemoveBtn label={t.name} onClick={() => change((x) => ({ ...x, traits: x.traits.filter((y) => y.id !== t.id) }))} />}
              </li>
            );
          })}
        </ul>
      </LoreSection>
      {!readOnly && (
        <LoreSection title="Каталог" aside={
          <input className="text-input lore-search" type="search" placeholder="Поиск" aria-label="Поиск по каталогу" value={query} onChange={(e) => setQuery(e.target.value)} />
        }>
          {groups.map(([g, title]) => {
            const items = DNA_CATALOG.filter((d) => d.group === g && (!q || d.name.toLowerCase().includes(q)));
            if (!items.length) return null;
            return (
              <div key={g} className="lore-catalog-group">
                <h4 className="lore-catalog-title">{title}</h4>
                <div className="lore-catalog">
                  {items.map((d) => {
                    const done = taken.has(d.id) && !d.stack;
                    return (
                      <button type="button" key={d.id} className="lore-catalog-item" disabled={done} onClick={() => take(d)}>
                        <span className={costClass(d.cost)}>{costText(d.cost)}</span>
                        <span>{d.name}</span>
                        {done && <span className="muted small">взято</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <form className="lore-custom" onSubmit={(e) => {
            e.preventDefault();
            if (!custom.name.trim()) return;
            change((x) => ({ ...x, traits: [...x.traits, { id: newLoreId(), name: custom.name.trim(), cost: custom.cost }] }));
            setCustom({ name: "", cost: 1 });
          }}>
            <span className="field-label">Своя особенность, цену назначает мастер</span>
            <div className="row">
              <input className="text-input lore-grow" value={custom.name} placeholder="Название" aria-label="Название своей особенности"
                onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
              <NumInput value={custom.cost} min={-50} max={50} onChange={(cost) => setCustom({ ...custom, cost })} title="Цена в расовых очках" />
              <button className="btn" disabled={!custom.name.trim()}>Добавить</button>
            </div>
          </form>
        </LoreSection>
      )}
    </div>
  );
}

/** Способности расы — те же карточки, что во вкладке «Способности» листа. */
function RaceAbilities({ r, change, readOnly }: { r: Race; change: Change<Race>; readOnly: boolean }) {
  const edit = (id: string) => (fn: (a: ActionData) => void) => change((x) => ({
    ...x,
    abilities: x.abilities.map((a) => {
      if (a.id !== id) return a;
      const next = normalizeAction(a) as unknown as ActionData;
      fn(next);
      return next as unknown as typeof a;
    }),
  }));
  return (
    <LoreSection title="Расовые способности" aside={<span className="muted small">работают как способности листа; цена идёт из расовых очков</span>}>
      {r.abilities.length === 0 && <p className="muted lore-empty-line">Врождённые умения расы: туман, яд, крик, свечение. У персонажа этой расы они появятся сами.</p>}
      <div className="action-list">
        {r.abilities.map((a) => (
          <div key={a.id} className="lore-race-ability">
            <ActionCard action={normalizeAction(a)} source={{ attackBonus: 0, dice: "" }} kind="ability" editing={!readOnly} readOnly
              onChange={readOnly ? undefined : edit(a.id)}
              onDelete={readOnly ? undefined : () => change((x) => ({ ...x, abilities: x.abilities.filter((y) => y.id !== a.id) }))} />
            <label className="lore-inline lore-race-points">
              <span className="muted small">цена в расовых очках</span>
              {readOnly ? <b className="lore-num">{a.racePoints}</b> : (
                <NumInput value={a.racePoints} min={-50} max={50} onChange={(racePoints) => change((x) => ({ ...x, abilities: x.abilities.map((y) => y.id === a.id ? { ...y, racePoints } : y) }))} />
              )}
            </label>
          </div>
        ))}
      </div>
      {!readOnly && (
        <button type="button" className="btn add-btn" onClick={() => change((x) => ({
          ...x,
          abilities: [...x.abilities, { ...ACTION_DEFAULTS, attack: false, damage: "none", id: newLoreId(), name: "Новая способность", mp: 0, racePoints: 0 }],
        }))}>
          Добавить способность
        </button>
      )}
    </LoreSection>
  );
}

// ---------- страна ----------

const COUNTRY_TABS = { overview: "Обзор", power: "Держава", gallery: "Галерея", lore: "Описание" } as const;

export function CountryForm({ entry: c, change, readOnly, plate, races }: FormProps<Country> & { races: Race[] }) {
  const [tab, setTab] = useState<keyof typeof COUNTRY_TABS>("overview");
  const set = <K extends keyof Country>(key: K) => (v: Country[K]) => change((x) => ({ ...x, [key]: v }));
  const f = (key: keyof Country, label: string, opts: { long?: boolean; placeholder?: string } = {}) => (
    <LoreField label={label} value={String(c[key] ?? "")} onChange={set(key) as (v: string) => void} readOnly={readOnly} {...opts} />
  );
  const balance = countryBalance(c);

  return (
    <>
      {plate(<BalanceMeter label="Очки страны" value={-balance} limit={COUNTRY_STAT_LIMIT * 2} />)}
      <LoreTabs tabs={COUNTRY_TABS} value={tab} onChange={setTab} />
      <div className="lore-body">
        {tab === "overview" && (
          <>
            <LoreSection title="Облик">
              <div className="lore-grid">
                <label className="field lore-field">
                  <span className="field-label">Основной цвет</span>
                  <span className="row">
                    {!readOnly && <input type="color" className="lore-color" value={c.color} aria-label="Цвет страны" onChange={(e) => set("color")(e.target.value)} />}
                    {readOnly ? <span className="lore-read">{c.colorName || "Не указано"}</span> : (
                      <input className="text-input lore-grow" value={c.colorName} placeholder="Фиолетовый и серебро" onChange={(e) => set("colorName")(e.target.value)} />
                    )}
                  </span>
                </label>
                {f("setting", "Сеттинг и культура", { placeholder: "Околояпонский, кочевой" })}
                {f("government", "Тип правления")}
              </div>
            </LoreSection>
            <LoreSection title="Население">
              {races.length > 0 && (
                <div className="lore-race-pick" role="group" aria-label="Расы страны">
                  {races.filter((x) => !readOnly || c.raceIds.includes(x.id)).map((x) => {
                    const on = c.raceIds.includes(x.id);
                    return (
                      <button type="button" key={x.id} className={"lore-race-chip" + (on ? " active" : "")} aria-pressed={on} disabled={readOnly}
                        onClick={() => set("raceIds")(on ? c.raceIds.filter((y) => y !== x.id) : [...c.raceIds, x.id])}>
                        {x.image ? <img src={x.image} alt="" /> : <GameIcon name="dna2" className="btn-icon" />}
                        {x.name || "Без названия"}
                      </button>
                    );
                  })}
                </div>
              )}
              {f("racesNote", "Кто ещё живёт и как к ним относятся", { long: true })}
            </LoreSection>
            <LoreSection title="Места">
              <div className="lore-grid">
                {f("capital", "Столица")}
                {f("cities", "Города", { long: true })}
                {f("planets", "Планеты", { long: true, placeholder: "Необязательно" })}
              </div>
            </LoreSection>
          </>
        )}
        {tab === "power" && <CountryPower c={c} change={change} readOnly={readOnly} />}
        {tab === "gallery" && (
          <LoreSection title="Картинки культуры" aside={<span className="muted small">город, корабль, одежда, оружие; если пусто, подберёт мастер</span>}>
            <div className="lore-gallery">
              {c.gallery.map((img, i) => (
                <ImageSlot key={i} value={img} label="Картинка" readOnly={readOnly}
                  onChange={(v) => change((x) => ({ ...x, gallery: v ? x.gallery.map((g, j) => j === i ? v : g) : x.gallery.filter((_, j) => j !== i) }))} />
              ))}
              {!readOnly && c.gallery.length < 6 && (
                <ImageSlot label="Добавить картинку" onChange={(v) => v && change((x) => ({ ...x, gallery: [...x.gallery, v] }))} />
              )}
              {readOnly && c.gallery.length === 0 && <p className="muted lore-empty-line">Картинок пока нет.</p>}
            </div>
          </LoreSection>
        )}
        {tab === "lore" && (
          <LoreSection title="Описание">
            {f("description", "История, устройство, чем живёт страна", { long: true })}
          </LoreSection>
        )}
      </div>
    </>
  );
}

const BEATS_VERB: Partial<Record<CountryStat, string>> = { tech: "бьют", religion: "бьёт", economy: "бьёт" };
const BEATS_WHOM: Partial<Record<CountryStat, string>> = { tech: "технологии", religion: "религию", economy: "экономику" };

function CountryPower({ c, change, readOnly }: { c: Country; change: Change<Country>; readOnly: boolean }) {
  const [roll, setRoll] = useState<{ stat: CountryStat; label: string; die: number; bonus: number }[] | null>(null);
  const total = roll?.reduce((a, x) => a + x.die + x.bonus, 0) ?? 0;
  const doRoll = () => setRoll(COUNTRY_SIZE_ROLLS.map((x) => ({ ...x, die: 1 + Math.floor(Math.random() * 20), bonus: c.stats[x.stat] })));
  return (
    <>
      <LoreSection title="Показатели" aside={<span className="muted small">сумма всех показателей должна быть 0</span>}>
        <div className="lore-stats">
          {(Object.keys(COUNTRY_STATS) as CountryStat[]).map((k) => (
            <StatRow key={k} name={COUNTRY_STATS[k]} value={c.stats[k]} limit={COUNTRY_STAT_LIMIT} readOnly={readOnly}
              onChange={(v) => change((x) => ({ ...x, stats: { ...x.stats, [k]: v } }))} />
          ))}
        </div>
      </LoreSection>
      <LoreSection title="Размер страны">
        <div className="lore-size">
          <div className="lore-size-value">
            {readOnly ? <span className="lore-big lore-num">{c.size ?? "?"}</span> : (
              <NumInput value={c.size ?? 0} min={0} max={999} className="lore-big" onChange={(v) => change((x) => ({ ...x, size: v }))} />
            )}
            <span className="muted">звёздных систем</span>
          </div>
          {!readOnly && (
            <div className="lore-size-roll">
              <button type="button" className="btn btn-primary" onClick={doRoll}>
                <GameIcon name="dice-twenty-faces-twenty" className="btn-icon" /> Бросить 3d20
              </button>
              {roll && (
                <>
                  <ul className="lore-roll">
                    {roll.map((x) => (
                      <li key={x.stat}><span>{x.label}</span><span className="lore-num">{x.die}{x.bonus ? (x.bonus > 0 ? ` + ${x.bonus}` : ` − ${-x.bonus}`) : ""}</span></li>
                    ))}
                    <li className="lore-roll-total"><span>Итого</span><b className="lore-num">{Math.max(0, total)}</b></li>
                  </ul>
                  <button type="button" className="btn" onClick={() => { change((x) => ({ ...x, size: Math.max(0, total) })); setRoll(null); }}>
                    Принять {Math.max(0, total)}
                  </button>
                  <span className="muted small">Можно взять и меньше выпавшего: введи число вручную.</span>
                </>
              )}
            </div>
          )}
        </div>
      </LoreSection>
      <LoreSection title="Конфликты">
        <ul className="lore-beats">
          {COUNTRY_BEATS.map(([a, b]) => (
            <li key={a}><b>{COUNTRY_STATS[a]}</b> {BEATS_VERB[a]} <b>{BEATS_WHOM[b]}</b></li>
          ))}
        </ul>
        <p className="muted small lore-rule">
          Случайное событие бывает дипломатическим или военным, к броску идёт модификатор дипломатии или воинственности.
          У кого нужный показатель выше, бросает дважды и берёт лучший результат; при равенстве оба бросают по разу.
        </p>
      </LoreSection>
    </>
  );
}

// ---------- божество ----------

const DEITY_TABS = { faith: "Вера", blessing: "Благословение", lore: "Описание" } as const;

export function DeityForm({ entry: d, change, readOnly, plate }: FormProps<Deity>) {
  const [tab, setTab] = useState<keyof typeof DEITY_TABS>("faith");
  const bb = blessingBudget(d);
  const set = <K extends keyof Deity>(key: K) => (v: Deity[K]) => change((x) => ({ ...x, [key]: v }));
  return (
    <>
      {plate(<BalanceMeter label="Благословение" value={bb.balance} limit={BLESSING_LIMIT}
        detail={bb.overLimit ? <span className="lore-error">предел ±{BLESSING_LIMIT}</span> : undefined} />)}
      <LoreTabs tabs={DEITY_TABS} value={tab} onChange={setTab} />
      <div className="lore-body">
        {tab === "faith" && (
          <>
            <LoreSection title="Основа">
              <div className="lore-grid lore-grid-symbol">
                <LoreField label="Стихия" value={d.element} onChange={set("element")} readOnly={readOnly} />
                <div className="field lore-field">
                  <span className="field-label">Символ религии</span>
                  <ImageSlot className="lore-symbol" value={d.symbol} label="Символ" readOnly={readOnly} fallback="sun-priest" onChange={set("symbol")} />
                  <span className="muted small">Если символа нет, берётся символ стихии.</span>
                </div>
              </div>
            </LoreSection>
            <div className="lore-split">
              <LoreSection title="Благодати">
                <TagList values={d.graces} onChange={set("graces")} suggestions={DEITY_HINTS.graces} readOnly={readOnly} placeholder="Что угодно богу" tone="good" />
              </LoreSection>
              <LoreSection title="Грехи">
                <TagList values={d.sins} onChange={set("sins")} suggestions={DEITY_HINTS.graces} readOnly={readOnly} placeholder="Что бог не прощает" tone="bad" />
              </LoreSection>
            </div>
            <div className="lore-split">
              <LoreSection title="Подношения">
                <TagList values={d.offerings} onChange={set("offerings")} suggestions={DEITY_HINTS.offerings} readOnly={readOnly} placeholder="Что приносят" />
              </LoreSection>
              <LoreSection title="Условия молитвы">
                <TagList values={d.prayer} onChange={set("prayer")} suggestions={DEITY_HINTS.prayer} readOnly={readOnly} placeholder="Где, когда, в каком виде" />
              </LoreSection>
            </div>
          </>
        )}
        {tab === "blessing" && <Blessing d={d} change={change} readOnly={readOnly} />}
        {tab === "lore" && (
          <LoreSection title="Описание">
            <LoreField label="Облик, история, во что верят последователи" value={d.description} onChange={set("description")} readOnly={readOnly} long />
          </LoreSection>
        )}
      </div>
    </>
  );
}

function Blessing({ d, change, readOnly }: { d: Deity; change: Change<Deity>; readOnly: boolean }) {
  const bl = d.blessing;
  const setBl = (fn: (b: Deity["blessing"]) => Deity["blessing"]) => change((x) => ({ ...x, blessing: fn(x.blessing) }));
  const editProp = (id: string, patch: Partial<Deity["blessing"]["properties"][number]>) =>
    setBl((b) => ({ ...b, properties: b.properties.map((p) => p.id === id ? { ...p, ...patch } : p) }));
  const lim = BLESSING_LIMIT;
  return (
    <>
      <p className="muted lore-rule">
        Каждый дар оплачивается слабостью: сумма должна выйти в 0, не больше {lim} в каждую сторону.
        Определённый навык не может быть характеристикой: пение песен, ковка одного вида оружия и подобное.
      </p>
      <LoreSection title="Бонусы">
        <div className="lore-stats">
          {(Object.keys(BLESSING_SLOTS) as BlessingSlot[]).map((k) => (
            <StatRow key={k} name={BLESSING_SLOTS[k]} value={bl.bonus[k]} limit={lim} readOnly={readOnly}
              onChange={(v) => setBl((b) => ({ ...b, bonus: { ...b.bonus, [k]: v } }))} />
          ))}
          <div className="lore-stat">
            {readOnly ? <span className="lore-stat-name">{bl.skill.name || "Определённый навык не выбран"}</span> : (
              <input className="text-input lore-stat-name" value={bl.skill.name} placeholder="Определённый навык" aria-label="Определённый навык"
                onChange={(e) => setBl((b) => ({ ...b, skill: { ...b.skill, name: e.target.value } }))} />
            )}
            <Bipolar value={bl.skill.value} limit={lim} />
            <Stepper value={bl.skill.value} min={-lim} max={lim} signed readOnly={readOnly} label="Определённый навык"
              onChange={(v) => setBl((b) => ({ ...b, skill: { ...b.skill, value: v } }))} />
          </div>
        </div>
      </LoreSection>
      <LoreSection title="Свойства и слабости">
        {bl.properties.length === 0 && <p className="muted lore-empty-line">Например, «свитки в 1,5 раза эффективнее» за +2 или «зависимость от влажности» за −5.</p>}
        <div className="lore-abilities">
          {bl.properties.map((p) => (
            <article key={p.id} className={"lore-ability " + (p.value < 0 ? "is-bad" : "is-good")}>
              <div className="lore-ability-head">
                {readOnly ? <h4>{p.name}</h4> : (
                  <input className="text-input lore-grow" value={p.name} placeholder="Свойство" aria-label="Свойство" onChange={(e) => editProp(p.id, { name: e.target.value })} />
                )}
                <Stepper value={p.value} min={-lim} max={lim} signed readOnly={readOnly} label={p.name || "Свойство"} onChange={(value) => editProp(p.id, { value })} />
                {!readOnly && <RemoveBtn label={p.name} onClick={() => setBl((b) => ({ ...b, properties: b.properties.filter((y) => y.id !== p.id) }))} />}
              </div>
              {readOnly ? (p.description && <p className="prose">{p.description}</p>) : (
                <textarea className="text-area" rows={2} value={p.description} placeholder="Подробности" aria-label="Подробности свойства"
                  onChange={(e) => editProp(p.id, { description: e.target.value })} />
              )}
            </article>
          ))}
        </div>
        {!readOnly && (
          <div className="lore-suggest">
            <button type="button" className="btn" onClick={() => setBl((b) => ({ ...b, properties: [...b.properties, { id: newLoreId(), name: "", value: -1, description: "" }] }))}>
              Добавить свойство
            </button>
            {DEITY_HINTS.properties.filter((h) => !bl.properties.some((p) => p.name === h.name)).map((h) => (
              <button type="button" key={h.name} className="lore-suggest-chip"
                onClick={() => setBl((b) => ({ ...b, properties: [...b.properties, { id: newLoreId(), name: h.name, value: h.value, description: "" }] }))}>
                {h.name} <span className="lore-cost">+{h.value}</span>
              </button>
            ))}
          </div>
        )}
      </LoreSection>
    </>
  );
}
