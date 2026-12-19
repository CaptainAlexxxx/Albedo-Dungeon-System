import { useState } from "react";
import {
  applyExchangeResult, awardDodge, classPointTypes, clearEffects, computeSheet, effectKeyName, exchangeKeys, exchangeValues, nextTurn, removeLasting,
  turnsUntil, turnsWord, uid,
  type Character, type EffectHost, type ExchangeRequest, type RuleSet, type ScheduledEffect,
} from "@dnd/engine";
import { flushCampaignSheet, releaseRemoteBuff, requestExchange, useNet } from "../net";
import { useActive, useNote, useRoll, useUpdate } from "../store";
import { ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";

const RUNTIME_FIELDS = ["hp", "mp", "abilityPoints", "classResources", "fighterRp", "tempHp", "conditions", "turn", "effects", "buffs", "statusEffects", "cooldowns", "uses", "concentration", "dismissedAutomaticEffects"] as const;

/**
 * Изменить персонажа вместе с эффектами: работаем на копии (броски уходят в журнал),
 * потом одним обновлением переносим в анкету то, что эффекты могли поменять.
 */
export function useEffectRunner() {
  const { c, rs, items } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const note = useNote();
  return (fn: (draft: Character, host: EffectHost) => void) => {
    const draft = structuredClone(c);
    const exchanges: ExchangeRequest[] = [];
    const online = useNet.getState().status === "online";
    const host: EffectHost = {
      roll: (label, notation) => doRoll(label, notation)?.total ?? 0,
      note: (label) => note(label),
      sheet: (ch) => computeSheet(ch, rs, items),
      exchange: online && canExchange(c.id) ? (req) => exchanges.push(req) : undefined,
      release: (r) => releaseRemoteBuff(r.characterId, r.buffId),
    };
    fn(draft, host);
    update((ch) => {
      for (const k of RUNTIME_FIELDS) (ch as unknown as Record<string, unknown>)[k] = structuredClone(draft[k]);
    });
    for (const req of exchanges) {
      const buffId = uid();
      void requestExchange({
        casterId: c.id, targetId: req.targetId, source: req.source, label: req.label, mode: req.mode, keys: req.keys, values: req.values, buffId,
      }).then((reply) => {
        if (!reply.ok) return note(`${req.source}: обмен с «${req.targetName}» не выполнен — ${reply.message}`);
        const names = Object.fromEntries(exchangeKeys(rs).map((k) => [k.id, k.name]));
        note(`${req.source} ⇄ ${reply.targetName}: ${req.keys.map((k) => {
          const theirs = exchangeValues(req.mode, req.values[k], reply.before[k])[1];
          return `${names[k] ?? k} ${req.values[k]}→${reply.mine[k]}, у цели ${reply.before[k]}→${theirs}`;
        }).join("; ")}`);
        update((ch) => applyExchangeResult(ch, computeSheet(ch, rs, items), rs, { ...req, targetName: reply.targetName }, buffId, reply.mine));
      });
    }
  };
}

/** Обмен идёт через сервер: анкета кастера должна быть в кампании (у мастера — любая). */
function canExchange(characterId: string): boolean {
  const net = useNet.getState();
  return net.role === "gm" || net.linked.includes(characterId);
}

/** Кого можно выбрать целью обмена: токены на столе, привязанные к анкетам. */
export function useExchangeTargets(selfId: string): { id: string; name: string }[] {
  const tokens = useNet((s) => s.table?.tokens);
  const seen = new Set<string>();
  return (tokens ?? []).flatMap((t) => {
    if (!t.characterId || t.characterId === selfId || seen.has(t.characterId)) return [];
    seen.add(t.characterId);
    return [{ id: t.characterId, name: t.name || "Без имени" }];
  });
}

function scheduledText(s: ScheduledEffect, turn: number, rs: RuleSet): string {
  const e = s.effect;
  const what = e.text.trim() || effectKeyName(e, rs) || { heal: "лечение", damage: "урон", note: "заметка" }[e.kind as "heal"] || "эффект";
  const left = turnsUntil(s, turn);
  const when = left === null ? "" : left === 0 ? "на этом ходу" : `через ${turnsWord(left)}`;
  const repeat = e.every > 0 ? `, каждые ${turnsWord(e.every)}${e.times ? `, осталось ${e.times - s.count}` : ""}` : "";
  const who = e.kind === "exchange" ? `обмен с «${s.targetName ?? "цель"}»` : e.to === "self" ? "вы" : "цель";
  return `${s.source} → ${who}: ${what.toLowerCase()} (${when}${repeat})`;
}

/** Номер хода, кнопка «Новый ход» и всё, что сейчас действует или ждёт своего хода. */
export function TurnBar() {
  const { c, rs, sheet, readOnly } = useActive();
  const run = useEffectRunner();
  const update = useUpdate();
  const [syncing, setSyncing] = useState(false);
  const table=useNet(s=>s.status==="online" ? s.table : undefined);
  const gm=useNet(s=>s.role==="gm");
  const send=useNet(s=>s.send);
  const combat=table?.combat;
  const managed=!!(combat?.characterIds?.includes(c.id) || table?.tokens.some(t=>t.characterId===c.id));
  const active=combat?.entries.find(entry=>entry.id===combat.currentId);
  const turn = c.turn ?? 0;
  const phase=managed ? combat ? "В бою · Раунд "+combat.round+" · "+(active
    ? active.characterId===c.id ? (gm ? "Ход — "+c.name : "Ваш ход") : "Ход — "+active.name
    : "Ожидание хода") : "Вне боя" : turn>0 ? "Ход "+turn : "Вне боя";
  const buffs = c.buffs ?? [];
  const scheduled = c.effects ?? [];
  const cooldowns = Object.entries(c.cooldowns ?? {}).filter(([, t]) => t > turn);
  const busy = turn > 0 || buffs.length > 0 || scheduled.length > 0 || cooldowns.length > 0;
  const changeTurn = (change: (draft: Character, host: EffectHost) => void) => {
    run(change);
    const net = useNet.getState();
    const hasSummon = net.table?.tokens.some((token) => token.summon?.ownerCharacterId === c.id);
    if (net.status !== "online" || net.role !== "player" || !hasSummon) return;
    setSyncing(true);
    void flushCampaignSheet(c.id).then((ok) => {
      if (!ok) useNet.setState({ error: "Ход сохранён в анкете. Призывы обновятся после синхронизации." });
      setSyncing(false);
    });
  };

  return (
    <div className="turn-bar">
      <div className="turn-head">
        <span className="turn-number" title="Ход боя: от него считаются задержки, длительности и перезарядки">
          <GameIcon className="btn-icon" name="hourglass" /> {phase}
        </span>
        {managed && gm && !readOnly && (combat ? <>
          <button className="btn" disabled={!combat.entries.length} onClick={()=>send({
            type:"gm:combatAdvance",id:combat.id,currentId:combat.currentId,round:combat.round
          })}>{combat.currentId?"Следующий ход":"Первый ход"}</button>
          <button className="btn btn-ghost" onClick={()=>send({type:"gm:combatEnd",id:combat.id})}>Завершить бой</button>
        </> : <button className="btn" onClick={()=>send({type:"gm:combatStart"})}>Начать бой</button>)}
        {managed && !gm && <span className="muted small">Ходами управляет мастер</span>}
        {!managed && !readOnly && (
          <button className="btn" disabled={syncing} title="Начало вашего хода: сработают эффекты, закончатся истёкшие" onClick={() => changeTurn((d, h) => nextTurn(d, rs, h))}>
            <GameIcon className="btn-icon" name="player-next" /> {turn > 0 ? "Новый ход" : "Начать бой"}
          </button>
        )}
        {!managed && !readOnly && busy && (
          <button className="btn btn-ghost" disabled={syncing} title="Снять все таймеры, перезарядки и состояния от эффектов" onClick={() => changeTurn((d, h) => clearEffects(d, h))}>
            <GameIcon className="btn-icon" name="cancel" /> Конец боя
          </button>
        )}
        {!readOnly && (managed ? !!combat : turn > 0) && classPointTypes(c).has("AP") && (
          <button className="btn" title="Подтвердить уворот и получить 1 AP" onClick={() => update((ch) => awardDodge(ch, sheet))}>
            Уворот
          </button>
        )}
      </div>
      {(c.concentration || buffs.length > 0 || scheduled.length > 0 || cooldowns.length > 0) && (
        <ul className="turn-effects">
          {c.concentration && !c.concentration.broken && <li className="turn-effect">
            <span>Концентрация · {c.concentration.name}</span>
            {!readOnly && <button className="btn btn-ghost" onClick={() => run((d) => {
              if (d.concentration) d.concentration.broken = true;
            })}>Прервать</button>}
          </li>}
          {buffs.map((b) => (
            <li key={b.id} className={`turn-effect ${b.to}`}>
              <BuffIcon kind={b.kind} keyId={b.key} value={b.value} rs={rs} />
              <span>
                {b.source} → {b.to === "self" ? "вы" : "цель"}: {b.label}
                <span className="muted"> · {b.until === null ? "пока не снимут" : `ещё ${turnsWord(Math.max(0, b.until - turn))}`}</span>
              </span>
              {!readOnly && <button className="icon-btn" title="Снять" onClick={() => run((d, h) => removeLasting(d, b.id, h))}><GameIcon className="btn-icon" name="cancel" /></button>}
            </li>
          ))}
          {scheduled.map((s) => (
            <li key={s.id} className={`turn-effect pending ${s.effect.to}`}>
              <GameIcon className="btn-icon" name={s.effect.every > 0 ? "cycle" : "hourglass"} />
              <span>{scheduledText(s, turn, rs)}</span>
              {!readOnly && <button className="icon-btn" title="Отменить" onClick={() => run((d) => void (d.effects = (d.effects ?? []).filter((x) => x.id !== s.id)))}><GameIcon className="btn-icon" name="cancel" /></button>}
            </li>
          ))}
          {cooldowns.map(([id, t]) => (
            <li key={id} className="turn-effect cooldown">
              <GameIcon className="btn-icon" name="sands-of-time" />
              <span>{actionName(c, rs, id)}: перезарядка, ещё {turnsWord(t - turn)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function actionName(c: Character, rs: RuleSet, id: string): string {
  return c.abilities.find((a) => a.id === id)?.name ?? c.techniqueEdits?.[id]?.name ?? rs.techniques.find((t) => t.id === id.split(":")[0])?.name ?? id;
}

function BuffIcon({ kind, keyId, value, rs }: { kind: "condition" | "modifier"; keyId: string; value: number; rs: RuleSet }) {
  const d = kind === "condition" ? rs.conditions.find((x) => x.id === keyId) : undefined;
  if (d) return <span className="btn-icon turn-glyph"><ConditionGlyph condition={d} /></span>;
  return <GameIcon className="btn-icon" name={kind === "condition" ? "sparkles" : value < 0 ? "arrow-dunk" : "upgrade"} />;
}
