import { useId, useState } from "react";
import {queueBag} from "../net";
import { ABILITY_POINTS, DAMAGE_TYPES, applyDamage, applyRest, damageTraitKeys, damageType, formatMod, getAbilityPoints, helpUp, isDead, manaRecovers, setAbilityPoints, withModifier, type AbilityPointType, type DamageType } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { NumInput, TextInput } from "./common";
import { activeConditions, ConditionIcons } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";
import { CharacterToken } from "./CharacterToken";
import { PortraitEditor } from "./PortraitEditor";
import { BuffDelta, BuffTip, Buffed, hasBuff, statBuff, type StatBuff } from "./Buffed";
import { flushCampaignSheet, personalBag, useNet } from "../net";

const POINT_HUE_SHIFT: Record<AbilityPointType, number> = { MP: 0, RP: 180, AP: -60, LP: -130, TP: 120, CP: 40, IP: 85 };
const BATTLE_POINT_RULES = {
  MP: "Мана полностью восстанавливается после отдыха и в начале боя.",
  RP: "В бою получаешь 1 RP за каждую единицу снятых HP, включая временные. В начале и конце боя запас равен 0.",
  AP: "В бою получаешь 1 AP за каждый подтверждённый уворот. В начале и конце боя запас равен 0.",
};

function Bar(props: { kind: "hp" | "mp"; cur: number; max: number; pointType?: AbilityPointType; describedBy?: string; onClick?: () => void }) {
  const pct = props.max > 0 ? Math.max(0, Math.min(100, (props.cur / props.max) * 100)) : 0;
  const label = props.pointType ?? "HP";
  const shift = props.pointType ? POINT_HUE_SHIFT[props.pointType] : 0;
  return (
    <button className={`bar bar-${props.kind}`} onClick={props.onClick} disabled={!props.onClick} aria-describedby={props.describedBy}>
      <span className="bar-fill" style={{ width: `${pct}%`, filter: shift ? `hue-rotate(${shift}deg)` : undefined }} />
      <span className="bar-text">
        {props.cur}/{props.max} {label}
      </span>
    </button>
  );
}

function PointTooltip({ id, type, attribute, buff }: { id: string; type: AbilityPointType; attribute: string; buff?: StatBuff }) {
  const { c } = useActive();
  const rule = type === "MP" && !manaRecovers(c) ? "Знак «Элементаль»: мана не восстанавливается от отдыха и в начале боя, только от зелий." : type === "MP" || type === "RP" || type === "AP" ? BATTLE_POINT_RULES[type] : (
    `Начальный запас 0. За успешную проверку характеристики «${attribute}» мастер может начислить до 3 ${type}. Уведомление появляется с итога 10. Бой и отдых запас не меняют.`
  );
  return (
    <span id={id} role="tooltip" className="point-tooltip">
      <strong>{type} · {ABILITY_POINTS[type].name}</strong>
      <span>Максимум зависит от характеристики «{attribute}».</span>
      <span>{rule}</span>
      {hasBuff(buff) && <span className="point-tooltip-buffs">
        {buff.rows.map((r, i) => (
          <span className="buff-tip-row" key={i}>
            <span className="buff-tip-label">{r.label}</span>
            <span className={`buff-tip-value ${r.value > 0 ? "up" : "down"}`}>{r.value > 0 ? "+" : "−"}{Math.abs(r.value)} к максимуму</span>
          </span>
        ))}
      </span>}
    </span>
  );
}

/** Окно правки здоровья или очков способностей. */
function ResourcePopover(props: { kind: "hp" | "mp"; onClose: () => void }) {
  const { c, sheet } = useActive();
  const update = useUpdate();
  const [amount, setAmount] = useState(1);
  const [incomingType, setIncomingType] = useState<DamageType>();
  const traits = damageTraitKeys.filter(({ id }) => (sheet.mods[id] ?? 0) > 0);
  const max = props.kind === "hp" ? sheet.maxHp : sheet.maxMp;
  const type = sheet.abilityPointType;
  const points = getAbilityPoints(c, sheet);
  const apply = (sign: 1 | -1) => {
    update((ch) => {
      if (props.kind === "mp") setAbilityPoints(ch, sheet, getAbilityPoints(ch, sheet) + sign * amount);
      else if (sign < 0) applyDamage(ch, sheet, amount, incomingType);
      else {
        ch.hp = Math.max(0, Math.min(max, ch.hp + amount));
        if (amount > 0) helpUp(ch);
      }
    });
    props.onClose();
  };
  return (
    <div className="popover" onClick={(e) => e.stopPropagation()}>
      <div className="popover-title">
        {props.kind === "hp" ? `Здоровье: ${c.hp}/${max}` : `${ABILITY_POINTS[type].name}: ${points}/${max}`}
        {props.kind === "hp" && c.tempHp > 0 ? ` (+${c.tempHp} врем.)` : ""}
      </div>
      <NumInput value={amount} min={0} onChange={setAmount} />
      {props.kind === "hp" && <>
        <label>Тип урона <select value={incomingType ?? ""} onChange={(event) => setIncomingType(damageType(event.target.value))}>
          <option value="">Без типа</option>
          {Object.entries(DAMAGE_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {traits.map(({ id, name }) => <div className="muted small" key={id} title={sheet.modSources[id]?.map((row) => row.label).join(", ")}>{name}</div>)}
      </>}
      <div className="popover-row">
        <button className="btn btn-danger" onClick={() => apply(-1)}>
          {props.kind === "hp" ? "Урон" : "Потратить"}
        </button>
        <button className="btn btn-ok" onClick={() => apply(1)}>
          {props.kind === "hp" ? "Лечение" : "Восстановить"}
        </button>
      </div>
      {props.kind === "hp" && (
        <div className="popover-row">
          <span className="muted">Временные HP</span>
          <NumInput value={c.tempHp} min={0} onChange={(v) => update((ch) => void (ch.tempHp = v))} />
        </div>
      )}
      <button className="btn btn-ghost" onClick={props.onClose}>
        Закрыть
      </button>
    </div>
  );
}

/** Круглая кнопка уровня: кольцо вокруг цифры заполняется опытом. */
function LevelBadge(props: { level: number; xp: number; maxXp: number; open: boolean; onClick?: () => void }) {
  const pct = props.maxXp > 0 ? Math.max(0, Math.min(1, props.xp / props.maxXp)) : 0;
  const r = 17;
  const length = 2 * Math.PI * r;
  return (
    <button type="button" className={`level-badge${props.open ? " open" : ""}`} onClick={props.onClick} disabled={!props.onClick}
      aria-label={`Уровень ${props.level}, опыт ${props.xp} из ${props.maxXp}`} aria-expanded={props.onClick ? props.open : undefined}
      title={`Опыт: ${props.xp} / ${props.maxXp}`}>
      <svg className="level-ring" viewBox="0 0 40 40" aria-hidden="true">
        <circle className="level-ring-track" cx="20" cy="20" r={r} />
        <circle className="level-ring-fill" cx="20" cy="20" r={r} strokeDasharray={length} strokeDashoffset={length * (1 - pct)} />
      </svg>
      <span className="level-number">{props.level}</span>
    </button>
  );
}

/** Панель опыта: точное значение, правка и добавление. */
function XpPopover(props: { onClose: () => void }) {
  const { c, sheet, rs, edit } = useActive();
  const update = useUpdate();
  const [amount, setAmount] = useState(1);
  /** Опыт сверх порога поднимает уровень, излишек переходит дальше. */
  const setXp = (xp: number) => {
    const next = { level:c.level, xp:Math.max(0,xp) };
    if (next.level !== c.level || next.xp !== c.xp) update((ch) => void Object.assign(ch, next));
  };
  return (
    <div className="popover xp-popover" onClick={(e) => e.stopPropagation()}>
      <div className="popover-title">Уровень {c.level}</div>
      {edit && (
        <div className="popover-row">
          <span className="muted">Уровень</span>
          <strong>{c.level} · Повышение во время отдыха</strong>
        </div>
      )}
      <div className="popover-row">
        <span className="muted">Опыт</span>
        {/* при вводе число копится как есть, уровень пересчитывается по уходу из поля или Enter */}
        <span className="xp-current" onBlur={() => setXp(c.xp)} onKeyDown={(e) => { if (e.key === "Enter") setXp(c.xp); }}>
          <NumInput value={c.xp} min={0} onChange={(v) => update((ch) => void (ch.xp = v))} /> / {sheet.maxXp}
        </span>
      </div>
      <div className="xp-meter" aria-hidden="true"><span style={{ width: `${sheet.maxXp > 0 ? Math.min(100, (c.xp / sheet.maxXp) * 100) : 0}%` }} /></div>
      <div className="popover-row">
        <NumInput value={amount} min={0} onChange={setAmount} />
        <button className="btn btn-ok" onClick={() => setXp(c.xp + amount)}>+ Добавить опыт</button>
      </div>
      <button className="btn btn-ghost" onClick={props.onClose}>
        Закрыть
      </button>
    </div>
  );
}

export function Header() {
  const { c, sheet, rs, edit, readOnly, campaignSheet, items } = useActive();
  const linked=useNet(s=>s.linked.includes(c.id));
  const pointTooltipId = useId();
  const pointType = sheet.abilityPointType;
  const pointAttribute = ABILITY_POINTS[pointType].attribute;
  const pointAttributeName = sheet.attributeById[pointAttribute]?.name ?? pointAttribute;
  const update = useUpdate();
  const doRoll = useRoll();
  const [pop, setPop] = useState<"hp" | "mp" | "xp" | null>(null);
  const [portraitId, setPortraitId] = useState<string | null>(null);
  const kmh = (n: number) => `${n} км/ч`;
  const speedBuff = statBuff(sheet, { title: "Скорость", keys: ["speed"], pick: (s) => s.speed, format: kmh, directOnly: true });
  const initBuff = statBuff(sheet, { title: "Инициатива", keys: ["initiative"], pick: (s) => s.initiative, via: "характеристики", format: formatMod });
  const acBuff = statBuff(sheet, { title: "Класс доспехов", keys: ["ac"], pick: (s) => s.armorClass, via: "характеристики" });
  const hpBuff = statBuff(sheet, { title: "Макс. HP", keys: ["maxHp"], pick: (s) => s.maxHp, via: "характеристики" });
  const mpBuff = statBuff(sheet, { title: `Макс. ${pointType}`, keys: ["maxMp", `pool:${pointType}`], pick: (s) => s.maxMp, via: "характеристики" });

  return (
    <header className="sheet-header" onClick={() => setPop(null)}>
      <div className="identity">
        <div className="avatar-wrap">
          {readOnly ? (
            <span className="avatar"><CharacterToken className={c.classInfo.name} avatar={c.avatar} portraitCrop={c.portraitCrop} /></span>
          ) : (
            <button type="button" className="avatar" aria-label="Настроить портрет токена" onClick={() => setPortraitId(c.id)}>
              <CharacterToken className={c.classInfo.name} avatar={c.avatar} portraitCrop={c.portraitCrop} />
            </button>
          )}
          {!readOnly && portraitId === c.id && (
            <PortraitEditor
              className={c.classInfo.name}
              initialAvatar={c.avatar}
              initialCrop={c.portraitCrop}
              onClose={() => setPortraitId(null)}
              onSave={(avatar, portraitCrop) => {
                update((ch) => {
                  ch.avatar = avatar;
                  ch.portraitCrop = portraitCrop;
                });
                setPortraitId(null);
              }}
            />
          )}
          <div className="level-anchor" onClick={(e) => e.stopPropagation()}>
            <LevelBadge level={c.level} xp={c.xp} maxXp={sheet.maxXp} open={pop === "xp"}
              onClick={readOnly ? undefined : () => setPop(pop === "xp" ? null : "xp")} />
            {pop === "xp" && <XpPopover onClose={() => setPop(null)} />}
          </div>
          <ConditionIcons active={activeConditions(sheet, rs)} />
        </div>
        <div className="identity-main">
          {edit ? (
            <TextInput className="name-input" value={c.name} onChange={(v) => update((ch) => void (ch.name = v))} />
          ) : (
            <h1 className="char-name">{c.name}</h1>
          )}
          <div className="bars" onClick={(e) => e.stopPropagation()}>
            <div className={"bar-anchor" + (hasBuff(hpBuff) ? " buffed" : "")} tabIndex={readOnly && hasBuff(hpBuff) ? 0 : undefined}>
              <Bar kind="hp" cur={c.hp + c.tempHp} max={sheet.maxHp} onClick={readOnly ? undefined : () => setPop(pop === "hp" ? null : "hp")} />
              {!pop && hasBuff(hpBuff) && <BuffTip buff={hpBuff} align="start" />}
              {pop === "hp" && <ResourcePopover kind="hp" onClose={() => setPop(null)} />}
            </div>
            <div className="bar-anchor" tabIndex={readOnly ? 0 : undefined} aria-describedby={readOnly && !pop ? pointTooltipId : undefined}>
              <Bar kind="mp" cur={getAbilityPoints(c, sheet)} max={sheet.maxMp} pointType={pointType}
                describedBy={!readOnly && !pop ? pointTooltipId : undefined}
                onClick={readOnly ? undefined : () => setPop(pop === "mp" ? null : "mp")} />
              {!pop && <PointTooltip id={pointTooltipId} type={pointType} attribute={pointAttributeName} buff={mpBuff} />}
              {pop === "mp" && <ResourcePopover kind="mp" onClose={() => setPop(null)} />}
            </div>
          </div>
        </div>
      </div>

      <div className="header-stats">
        <div className="hstat">
          <Buffed buff={speedBuff} className="hstat-value">{kmh(sheet.speed)}</Buffed>
          <div className="hstat-label">Скорость</div>
        </div>
        <button className="hstat hstat-btn" onClick={() => doRoll("Инициатива", withModifier(rs.checkDie, sheet.initiative), { check: true })}>
          <span className={"hstat-value" + (hasBuff(initBuff) ? ` buffed ${initBuff.delta > 0 ? "up" : initBuff.delta < 0 ? "down" : ""}` : "")}>
            <span className="buffed-value">{formatMod(sheet.initiative)}</span>
            {hasBuff(initBuff) && <><BuffDelta delta={initBuff.delta} /><BuffTip buff={initBuff} /></>}
          </span>
          <div className="hstat-label">Инициатива</div>
        </button>
        <div className="hstat">
          <Buffed buff={acBuff} className="hstat-value">{sheet.armorClass}</Buffed>
          <div className="hstat-label">КД</div>
        </div>
        <div className="hstat">
          <div className="hstat-value hstat-stepper">
            {!readOnly && (
              <button className="step" onClick={() => update((ch) => void (ch.inspiration = Math.max(0, ch.inspiration - 1)))}>
                −
              </button>
            )}
            {c.inspiration}
            {!readOnly && (
              <button className="step" onClick={() => update((ch) => void ch.inspiration++)}>
                +
              </button>
            )}
          </div>
          <div className="hstat-label">Вдохновение</div>
        </div>
      </div>

      <div className="header-right">
        <div className="hstat">
          <div className="hstat-value">
            {edit && (campaignSheet||!linked) ? (
              <NumInput value={c.gold} min={0} onChange={(v) => update((ch) => void (ch.gold = v))} />
            ) : (
              c.gold.toLocaleString("ru-RU")
            )}
          </div>
          <div className="hstat-label">
            <GameIcon className="coin" name="two-coins" /> Золото
          </div>
        </div>
        {!readOnly && (
        <button
          className="hstat hstat-btn"
          disabled={isDead(c)}
          title={isDead(c) ? "Мёртвому отдых не поможет" : undefined}
          onClick={async () => {
            if (!confirm("Отдохнуть? HP, очки и заряды предметов восстановятся по правилам отдыха.")) return;
            const net = useNet.getState();
            const bag = personalBag(net, c.id);
            const localBag = net.localBags[c.id] || (net.localStash && bag);
            if (campaignSheet || (net.status === "online" && net.linked.includes(c.id) && !localBag)) {
              if (!await flushCampaignSheet(c.id) || !useNet.getState().send({ type: "inventory:rest", characterId: c.id })) {
                useNet.setState({ error: "Не удалось передать отдых мастеру." });
              }
              return;
            }
            if(net.table?.combat?.characterIds?.includes(c.id)){useNet.setState({error:"Сначала завершите бой"});return}
            const rested=applyRest(c,rs,items);
            if(rested.level>c.level&&linked)useNet.setState(state=>({rested:{...state.rested,[c.id]:(state.rested[c.id]??0)+c.xp-rested.xp}}));
            update((character) => Object.assign(character, rested));
            if (bag?.some((item) => item.chargesSpent)) {
              queueBag(c.id,{kind:"restCharges"});
              useNet.setState({ localBags: { ...net.localBags, [c.id]: bag.map(({ chargesSpent: _spent, ...item }) => item) } });
            }
          }}
        >
          <div className="hstat-value">Отдых</div>
          <div className="hstat-label">
            <GameIcon className="rest-icon" name="campfire" />
          </div>
        </button>
        )}
      </div>
    </header>
  );
}
