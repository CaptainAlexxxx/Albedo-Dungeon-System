import { useRef, useEffect, useState } from "react";
import {
  BASE_RACES,
  BIRTH_SIGNS,
  CLASS_PRESETS,
  CLASS_EQUIPMENT_ITEMS,
  applyBirthSign,
  applyRace,
  classPointMax,
  classPointTypes,
  signFits,
  classProficiencies,
  computeSheet,
  libraryItemFields,
  newLoreEntry,
  uid,
  type BirthSignId,
  type PortraitCrop,
  type Race,
} from "@dnd/engine";
import { useStore } from "../store";
import { useNet } from "../net";
import { useLore } from "./LorePicker";
import { CharacterToken, tokenFrameSrc } from "./CharacterToken";
import { PortraitEditor } from "./PortraitEditor";
import { GameIcon } from "./GameIcon";
import { libraryItemIcon } from "./itemIcons";
import { SIGN_ICON, raceExtras, raceIcon, raceStats } from "./birthIcons";
import "./skill-tree.css";

const kits: Record<(typeof CLASS_PRESETS)[number]["id"], [string, string]> = {
  Artificer: ["lightHammer tools-smith leather", "crossbow bolt tools-tinker"],
  Barbarian: ["greataxe javelin", "battleaxe wooden-shield"],
  Bard: ["rapier lute leather", "shortbow arrow flute"],
  Cleric: ["mace holy-amulet shield", "crossbow bolt holy-amulet"],
  Druid: ["sickle wooden-shield", "quarterstaff focus-crystal"],
  Fighter: ["longsword shield leather", "longbow arrow leather"],
  Monk: ["quarterstaff dart", "shortsword javelin"],
  Paladin: ["longsword shield holy-amulet", "greatsword holy-amulet"],
  Ranger: ["longbow arrow leather", "shortsword dagger leather"],
  Rogue: ["rapier leather lock-picks", "shortbow arrow lock-picks"],
  Sorcerer: ["dagger focus-orb", "quarterstaff focus-crystal"],
  Warlock: ["crossbow bolt focus-rod", "dagger leather focus-wand"],
  Wizard: ["quarterstaff spellbook", "dagger spellbook focus-wand"],
};
const features = [
  { name: "Стальная хватка", cost: 2, stat: "str", bonus: 2, text: "Сила +2. Всегда проверяете узлы сами." },
  { name: "Тихий шаг", cost: 2, stat: "dex", bonus: 2, text: "Ловкость +2. Пугаете друзей внезапным появлением." },
  { name: "Золотой голос", cost: 2, stat: "cha", bonus: 2, text: "Харизма +2. Сперва пробуете договориться." },
  { name: "Счастливая монета", cost: 1, stat: "luck", bonus: 1, text: "Удача +1. Доверяете выбор монете." },
  { name: "Полевой лекарь", cost: 1, stat: "wis", bonus: 1, text: "Мудрость +1. Начинаете с зельем лечения." },
  { name: "Книжник", cost: 1, stat: "int", bonus: 1, text: "Интеллект +1. Записываете даже слухи." },
  { name: "Хрупкое сложение", cost: -1, stat: "str", bonus: -2, text: "Сила −2. Просите друзей помочь с поклажей." },
  { name: "Резкий нрав", cost: -1, stat: "cha", bonus: -2, text: "Харизма −2. Говорите всё, что думаете." },
];
const stages = ["Раса", "Класс", "Знак", "Черты", "Характеристики", "Снаряжение", "Портрет"];
const costs = [0, 1, 2, 3, 4, 5, 7, 9];
const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
/** Без `onClose` мастер создания встроен в страницу: первый запуск, закрывать его некуда. */
export function CreateCharacterDialog({ onClose }: { onClose?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const rs = useStore((s) => s.ruleset),
    add = useStore((s) => s.addCharacter);
  const lore = useLore();
  // до первой связи с мастером базовые расы берём из правил, потом — из редактора кампании
  const synced = useNet((s) => s.lore.some((e) => e.id.startsWith("base:")));
  const own = lore.filter((e): e is Race => e.kind === "race");
  const races = synced ? own : [...own, ...BASE_RACES.filter((base) => !own.some((r) => r.id === base.id || r.name === base.name))];
  const [stage, go] = useState(0),
    [race, setRace] = useState(""),
    [custom, setCustom] = useState(""),
    [affinity, setAffinity] = useState("tal");
  const [cls, choose] = useState<(typeof CLASS_PRESETS)[number]["id"]>(),
    [skills, train] = useState<string[]>([]);
  const [sign, setSign] = useState<BirthSignId>(),
    [best, setBest] = useState(""),
    [second, setSecond] = useState("");
  const [traits, pick] = useState<string[]>([]),
    [kit, equip] = useState(-1);
  const [scores, set] = useState(rs.attributes.map(() => 8)),
    [dice, roll] = useState<number[][]>([]),
    [order, sort] = useState(rs.attributes.map((_, i) => i)),
    [random, mode] = useState(false);
  const [name, rename] = useState(""),
    [avatar, portrait] = useState<string>(),
    [crop, frame] = useState<PortraitCrop>(),
    [editor, edit] = useState(false);
  const prof = classProficiencies(cls ?? "", rs);
  const chosen = features.filter((f) => traits.includes(f.name));
  const remaining = 2 - chosen.reduce((a, b) => a + b.cost, 0);
  const points = Math.round((27 * scores.length) / 6) - scores.reduce((a, b) => a + costs[b - 8], 0);
  const results = dice.map((d) => d.reduce((sum, v) => sum + v, 0) - Math.min(...d));
  const raceName = race === "custom" ? custom.trim() : (races.find((r) => r.id === race)?.name ?? "");
  const chosenRace = races.find((r) => r.id === race);
  const pointType = CLASS_PRESETS.find((p) => p.id === cls)?.abilityPointType ?? "MP";
  const chosenSign = BIRTH_SIGNS.find((s) => s.id === sign);
  const ready = [
    !!raceName,
    !!cls && skills.length === prof.count,
    !!sign && (sign !== "unicorn" || (!!best && !!second && best !== second)),
    remaining === 0,
    random ? !!dice.length : points === 0,
    kit !== -1,
    !!name.trim(),
  ];
  const loadout = (k: number) =>
    cls ? kits[cls][k].split(" ").map((x) => CLASS_EQUIPMENT_ITEMS.find((i) => i.id === "5e14:" + x)!) : [];
  useEffect(() => {
    if (onClose) dialog.current?.showModal();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function finish() {
    if (!cls || !sign || !ready.every(Boolean)) return;
    const selected = races.find((r) => r.id === race);
    const raceData = selected ?? {
      ...(newLoreEntry("race") as Race),
      name: raceName,
      stats: { [affinity]: 1 },
    };
    if (
      add(cls, skills, (c) => {
        c.name = name.trim();
        applyRace(c, raceData);
        applyBirthSign(c, sign === "unicorn" ? { id: sign, stats: [best, second] } : { id: sign });
        c.characterFeatures = chosen.map(f=>({id:uid(),text:f.name+" · "+f.text}));
        c.birthTraits = chosen.map(({ name, stat, bonus }) => ({ name, stat, bonus }));

        c.attributes = Object.fromEntries(rs.attributes.map((a, i) => [a.id, random ? results[order[i]] : scores[i]]));
        const pack = loadout(kit);
        if (traits.includes("Полевой лекарь"))
          pack.push(CLASS_EQUIPMENT_ITEMS.find((i) => i.id === "5e14:potion-healing")!);
        c.inventory = pack.map((i) => ({ ...libraryItemFields(i), qty: !i.type && i.ammoKind ? 10 : 1, id: uid() }));
        c.avatar = avatar;
        c.portraitCrop = crop;
        c.gold = 20;
        const sheet = computeSheet(c, rs);
        c.hp = sheet.maxHp;
        c.mp = classPointTypes(c).has("MP") ? classPointMax(sheet, "MP") : sheet.maxMana;
      })
    ) {
      if (!selected) useNet.setState((s) => ({ localLore: { ...s.localLore, [raceData.id]: raceData } }));
      const net = useNet.getState();
      const created = useStore.getState().activeId;
      if (net.role === "player" && !net.linked.includes(created)) net.toggleLinked(created);
      onClose?.();
    }
  }
  return (
    <dialog
      className={"modal character-create hero-workshop" + (onClose ? "" : " hero-inline")}
      open={onClose ? undefined : true}
      ref={dialog}
      onCancel={onClose}
      aria-label="Создание персонажа"
    >
      <div className="modal-head">
        <h3>{stages[stage]}</h3>
        <span className="muted">{stage + 1} / {stages.length}</span>
      </div>
      <nav>
        {stages.map((s, i) => (
          <span
            key={s}
            className={i <= stage ? "done" : ""}
            aria-current={i === stage ? "step" : undefined}
            data-step={i + 1}
          >
            {s}
          </span>
        ))}
      </nav>
      {stage === 0 && (
        <>
          <p>Выберите происхождение героя или создайте свою расу.</p>
          <div className="hero-options">
            {races.map((r) => (
              <button key={r.id} aria-pressed={race === r.id} onClick={() => setRace(r.id)}>
                <GameIcon name={raceIcon(r.id)} />
                {r.name}
                <small>{raceStats(r, rs) || r.description.slice(0, 100)}</small>
              </button>
            ))}
            <button aria-pressed={race === "custom"} onClick={() => setRace("custom")}>
              + Новая раса
            </button>
          </div>
          {chosenRace && (
            <div className="hero-detail" aria-live="polite">
              <b>{chosenRace.name}</b>
              {chosenRace.description && <p>{chosenRace.description.slice(0, 400)}</p>}
              <p>{raceExtras(chosenRace, rs)}</p>
              {chosenRace.abilities.map((a) => (
                <p key={a.id}>Способность «{a.name}»{a.note ? `. ${a.note}` : ""}</p>
              ))}
            </div>
          )}
          {race === "custom" && (
            <div className="row">
              <input
                className="text-input"
                maxLength={50}
                placeholder="Название расы"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
              <select value={affinity} onChange={(e) => setAffinity(e.target.value)}>
                {rs.attributes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} +1
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
      {stage === 1 && (
        <>
          <div className="class-tiles">
            {CLASS_PRESETS.map((p) => (
              <label className="class-tile" key={p.id}>
                <input
                  type="radio"
                  checked={cls === p.id}
                  name="class"
                  onChange={() => {
                    choose(p.id);
                    if (chosenSign && !signFits(chosenSign, p.abilityPointType)) setSign(undefined);
                    train([]);
                    equip(-1);
                  }}
                />
                <span className="class-tile-content">
                  <img alt="" src={tokenFrameSrc(p.id)} />
                  {p.label}
                </span>
              </label>
            ))}
          </div>
          {cls && (
            <fieldset>
              <legend>
                Владения · {skills.length} из {prof.count}
              </legend>
              <div className="starter-skills">
                {prof.skills.map((s) => (
                  <label key={s.id}>
                    <input
                      type="checkbox"
                      checked={skills.includes(s.id)}
                      disabled={!skills.includes(s.id) && skills.length >= prof.count}
                      onChange={() => train(toggle(skills, s.id))}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}
      {stage === 2 && (
        <>
          <p>Под каким знаком родился герой? Сменить его потом нельзя.</p>
          <div className="hero-options sign-options">
            {BIRTH_SIGNS.map((s) => {
              const fits = signFits(s, pointType);
              return (
                <button key={s.id} disabled={!fits} aria-pressed={sign === s.id} onClick={() => setSign(s.id)}>
                  <GameIcon name={SIGN_ICON[s.id]} />
                  <b>{s.name}</b>
                  <small>{s.motto}</small>
                  <span>{fits ? s.text : s.needs === "mana" ? "Только для классов с MP" : "Недоступна классам с MP"}</span>
                </button>
              );
            })}
          </div>
          {sign === "unicorn" && (
            <div className="hero-detail sign-stats">
              {([["Характеристика +5", best, setBest, second], ["Характеристика +3", second, setSecond, best]] as const).map(([label, value, change, other]) => (
                <label key={label}>
                  {label}
                  <select value={value} onChange={(e) => change(e.target.value)}>
                    <option value="" disabled>
                      Выберите
                    </option>
                    {rs.attributes.map((a) => (
                      <option key={a.id} value={a.id} disabled={a.id === other}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
        </>
      )}
      {stage === 3 && (
        <>
          <p>
            Потратьте ровно 2 очка. Выбрано {traits.length} из 3 · Осталось {remaining}
          </p>
          <div className="hero-options">
            {features.map((f) => (
              <button
                key={f.name}
                disabled={traits.length >= 3 && !traits.includes(f.name)}
                aria-pressed={traits.includes(f.name)}
                onClick={() => pick(toggle(traits, f.name))}
              >
                <b>{f.name}</b>
                <small>{f.text}</small>
                {f.cost > 0 ? "−" + f.cost : "+" + -f.cost} очк.
              </button>
            ))}
          </div>
        </>
      )}
      {stage === 4 && (
        <>
          <div className="row">
            <button className="btn" onClick={() => mode(false)}>
              Распределить · {points} осталось
            </button>
            <button
              className="btn"
              onClick={() => {
                mode(true);
                if (!dice.length)
                  roll(scores.map(() => Array.from({ length: 4 }, () => 1 + Math.floor(Math.random() * 6))));
              }}
            >
              Бросить 4d6
            </button>
          </div>
          <p className="muted">
            {random
              ? "Младшая кость отброшена. Выберите результат, чтобы поменять значения местами."
              : "Начало с 8. Повышение до 14 и 15 стоит по два очка."}
          </p>
          {rs.attributes.map((a, i) => (
            <div key={a.id} className="hero-score">
              <span>{a.name}</span>
              {random ? (
                <select
                  style={{ gridColumn: "span 3" }}
                  value={order[i]}
                  onChange={(e) => {
                    const next = [...order],
                      j = next.indexOf(+e.target.value);
                    [next[i], next[j]] = [next[j], next[i]];
                    sort(next);
                  }}
                >
                  {results.map((v, j) => (
                    <option value={j} key={j}>
                      {v} · {dice[j].join(" ")}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <button
                    className="btn"
                    disabled={scores[i] <= 8}
                    onClick={() => set(scores.map((v, j) => (i === j ? v - 1 : v)))}
                  >
                    −
                  </button>
                  <strong>{scores[i]}</strong>
                  <button
                    className="btn"
                    disabled={scores[i] >= 15 || points < (scores[i] >= 13 ? 2 : 1)}
                    onClick={() => set(scores.map((v, j) => (i === j ? v + 1 : v)))}
                  >
                    +
                  </button>
                </>
              )}
            </div>
          ))}
        </>
      )}
      {stage === 5 && (
        <>
          <p>Один комплект и 20 золотых на дорогу.</p>
          <div className="hero-options">
            {[0, 1].map((k) => (
              <button key={k} aria-pressed={kit === k} onClick={() => equip(k)}>
                {loadout(k).map((i) => (
                  <span className="kit-line" key={i.id}>
                    <GameIcon name={libraryItemIcon(i)} /> {i.name}
                    {!i.type && i.ammoKind ? " ×10" : ""}
                  </span>
                ))}
              </button>
            ))}
          </div>
        </>
      )}
      {stage === 6 && (
        <div className="hero-portrait">
          <CharacterToken className={cls} avatar={avatar} portraitCrop={crop} />
          <button className="btn" onClick={() => edit(true)}>
            Выбрать портрет
          </button>
          <input
            className="text-input"
            placeholder="Имя героя"
            maxLength={60}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <small>
            {raceName} · {CLASS_PRESETS.find((p) => p.id === cls)?.label} · {chosenSign?.name} · {traits.join(", ")}
          </small>
        </div>
      )}
      <div className="modal-actions">
        {(stage > 0 || onClose) && (
          <button className="btn" onClick={() => (stage ? go(stage - 1) : onClose?.())}>
            {stage ? "Назад" : "Отмена"}
          </button>
        )}
        <button
          className="btn btn-primary"
          disabled={!ready[stage]}
          onClick={() => (stage === 6 ? finish() : go(stage + 1))}
        >
          {stage === 6 ? "Создать персонажа" : "Далее"}
        </button>
      </div>
      {editor && (
        <PortraitEditor
          className={cls ?? ""}
          initialAvatar={avatar}
          initialCrop={crop}
          onClose={() => edit(false)}
          onSave={(a, p) => {
            portrait(a);
            frame(p);
            edit(false);
          }}
        />
      )}
    </dialog>
  );
}
