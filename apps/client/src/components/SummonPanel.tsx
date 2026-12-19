import { useState } from "react";
import { TARGET_SIDES, turnsWord, type SummonCheck, type Token } from "@dnd/engine";
import { requestSummon } from "../net";
import { Field, NumInput } from "./common";

type Props = { onClose: () => void } & (
  | { checks: SummonCheck[]; token?: never }
  | { token: Token; targets: Token[]; mpp: number; gm: boolean; controls: boolean }
);

export function SummonPanel(props: Props) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [skillId, setSkillId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [amount, setAmount] = useState(1);
  const [color, setColor] = useState<string>();
  const send = async (command: Parameters<typeof requestSummon>[0]) => {
    if (busy) return;
    setBusy(true);
    setError((await requestSummon(command)) ?? "");
    setBusy(false);
  };

  if (!props.token) return <>
    <div className="hud-panel-title">Проверки призывов</div>
    {props.checks.map((check) => (
      <div className="summon-check" key={check.id}>
        <b>{check.target}</b>
        <div className="small">{check.skill} · {check.detail}</div>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => void send({ kind: "resolve", id: check.id, success: true })}>Навык сработал</button>
          <button className="btn" disabled={busy} onClick={() => void send({ kind: "resolve", id: check.id, success: false })}>Не сработал</button>
        </div>
      </div>
    ))}
    {error && <div className="alert alert-error">{error}</div>}
    <button className="btn" onClick={props.onClose}>Закрыть</button>
  </>;

  const { token, targets, mpp, gm, controls } = props;
  const summon = token.summon!;
  const skill = summon.skills?.find((entry) => entry.id === skillId) ?? summon.skills?.[0];
  const inRange = skill?.needsTarget ? targets.filter((target) =>
    Math.hypot(token.x - target.x, token.y - target.y) * mpp <= skill.radius) : [];
  const chosen = inRange.find((target) => target.id === targetId)?.id ?? "";
  return <>
    <div className="hud-panel-title">{token.name}</div>
    <div>{summon.hp}/{summon.maxHp} HP · КД {summon.ac}{summon.kind !== "object" && ` · Мана ${summon.mp}/${summon.maxMp}`}</div>
    {summon.nextIn !== undefined && <div className="small">Сработает через {turnsWord(summon.nextIn)}</div>}
    {summon.expiresIn !== undefined && <div className="small">Осталось {turnsWord(summon.expiresIn)}</div>}
    {summon.acted && <div className="small">Навык на этом ходу уже использован.</div>}
    {summon.passive?.map((line) => <div className="small muted" key={line}>Сам: {line}</div>)}
    {controls && (
      <div className="row summon-color-controls">
        <label>Цвет токена <input type="color" value={color ?? token.color} disabled={busy} onChange={(event) => setColor(event.currentTarget.value)} /></label>
        <button className="btn" disabled={busy || !color || color === token.color} onClick={() => {
          if (color) void send({ kind: "color", id: token.id, color });
        }}>Применить</button>
      </div>
    )}
    {controls && skill && <>
      <Field label="Навык">
        <select value={skill.id} onChange={(event) => { setSkillId(event.target.value); setTargetId(""); }}>
          {summon.skills?.map((entry) => (
            <option value={entry.id} key={entry.id}>{entry.name}{entry.mp ? ` · ${entry.mp} маны` : ""}</option>
          ))}
        </select>
      </Field>
      {skill.needsTarget && <Field label={`Цель в пределах ${skill.radius} м`}>
        <select value={chosen} onChange={(event) => setTargetId(event.target.value)}>
          <option value="">{inRange.length ? "Выбери цель" : "Нет целей в пределах дальности"}</option>
          {inRange.map((target) => <option value={target.id} key={target.id}>{target.name}</option>)}
        </select>
      </Field>}
      {skill.moveTo && <div className="small">Идёт к ближайшей цели ({TARGET_SIDES[skill.moveTo]}) и {skill.shape === "circle" ? "бьёт по области" : "бьёт её"}</div>}
      {skill.shape === "circle" && <div className="small">Все цели в радиусе {skill.radius} м</div>}
      <button className="btn btn-primary" disabled={busy || summon.acted || skill.mp > summon.mp || (skill.needsTarget && !chosen)}
        onClick={() => void send({ kind: "skill", id: token.id, skillId: skill.id, turn: summon.turn, targetId: chosen || undefined })}>Использовать</button>
    </>}
    {gm && <>
      <Field label="Урон или лечение"><NumInput value={amount} min={1} onChange={setAmount} /></Field>
      <div className="row">
        <button className="btn" disabled={busy || amount < 1} onClick={() => void send({ kind: "hp", id: token.id, amount: -amount })}>Нанести урон</button>
        <button className="btn" disabled={busy || amount < 1} onClick={() => void send({ kind: "hp", id: token.id, amount })}>Вылечить</button>
      </div>
    </>}
    {error && <div className="alert alert-error">{error}</div>}
    <div className="row">
      {controls && <button className="btn btn-danger" disabled={busy} onClick={() => void send({ kind: "dismiss", id: token.id })}>Убрать призыв</button>}
      <button className="btn" onClick={props.onClose}>Закрыть</button>
    </div>
  </>;
}
