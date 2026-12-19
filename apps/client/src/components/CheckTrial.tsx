import { useEffect, useRef, useState } from "react";
import { CREATION_SLOTS, RARITIES, RARITY_IDS, TRIAL_ROLLS, trialSuccesses, type Rarity, type Trial } from "@dnd/engine";
import { useNet } from "../net";
import { GameIcon } from "./GameIcon";
import { rarityStyle } from "./GearEditor";
import { StatusText } from "./StatusText";
import "./check-trial.css";

const BREW_TIERS = [
  "Мутное зелье и побочный дебафф",
  "Простое зелье",
  "Крепкое зелье",
  "Превосходное зелье и побочный бафф",
];

/**
 * Три проверки подряд: ремесло для камня создания, алхимия для зелья.
 * Каждый бросок делает сервер; кружок загорается зелёным или красным, а после третьего приходит итог.
 */
export function CheckTrial({ trial }: { trial: Trial }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const error = useNet((s) => s.inventoryError);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => node?.close();
  }, []);
  // ответ сервера или ошибка снимают ожидание
  useEffect(() => setWaiting(false), [trial.rolls.length, error]);

  const craft = trial.skill === "craft";
  const done = trial.rolls.length >= TRIAL_ROLLS;
  const successes = trialSuccesses(trial);
  const send = (message: Parameters<ReturnType<typeof useNet.getState>["send"]>[0]) => {
    useNet.setState({ inventoryError: "" });
    return useNet.getState().send(message);
  };
  const subject = trial.params.kind === "creation"
    ? `Камень создания, слот «${CREATION_SLOTS[trial.params.slot].label}»`
    : `${trial.params.firstName} и ${trial.params.secondName}`;
  const odds = trial.chances?.[successes] as Record<Rarity, number> | undefined;
  const outcomeRarity = trial.outcome?.rarity as Rarity | undefined;

  return (
    <dialog ref={dialog} className="check-trial" aria-label={craft ? "Проверки ремесла" : "Проверки алхимии"}
      onCancel={(e) => { if (!trial.outcome) e.preventDefault(); else send({ type: "trial:close", characterId: trial.characterId }); }}>
      <div className="check-trial-card">
        <div className="check-trial-head">
          <GameIcon name={craft ? "anvil-impact" : "round-bottom-flask"} />
          <div>
            <h3>{craft ? "Ремесло" : "Алхимия"}: три броска</h3>
            <p>{subject}</p>
          </div>
        </div>

        <div className="check-pips" role="list" aria-label={`Успехов ${successes} из ${trial.rolls.length}`}>
          {Array.from({ length: TRIAL_ROLLS }, (_, index) => {
            const roll = trial.rolls[index];
            const state = roll ? (roll.ok ? "ok" : "fail") : index === trial.rolls.length ? "next" : "";
            return (
              <div key={index} role="listitem" className={`check-pip ${state}`}
                aria-label={roll ? `Бросок ${index + 1}: ${roll.total}, ${roll.ok ? "успех" : "провал"}` : `Бросок ${index + 1} впереди`}>
                {roll ? roll.total : index + 1}
                <small>{roll ? (roll.ok ? "успех" : "провал") : "впереди"}</small>
              </div>
            );
          })}
        </div>

        <p className="check-trial-note">
          {craft ? "Ремесло" : "Алхимия"} {trial.bonus >= 0 ? "+" : "−"}{Math.abs(trial.bonus)} против сложности {trial.dc} на каждый бросок.
        </p>

        {!trial.outcome && (craft && odds
          ? <div className="check-trial-odds" aria-label="Шансы редкости сейчас">
            {RARITY_IDS.filter((id) => odds[id] > 0).map((id) => (
              <span key={id} style={rarityStyle(id)}>{RARITIES[id].label} {odds[id] < 0.1 ? "<0.1" : odds[id].toFixed(1)}%</span>
            ))}
          </div>
          : !craft && <p className="check-trial-note">Сейчас выходит: {BREW_TIERS[successes].toLowerCase()}.</p>)}

        {trial.outcome && (
          <div className="check-outcome" style={rarityStyle(outcomeRarity)} role="status">
            <strong>{trial.outcome.title}</strong>
            {outcomeRarity && <p className="rarity-name" style={rarityStyle(outcomeRarity)}>{RARITIES[outcomeRarity].label}</p>}
            {trial.outcome.lines.map((line) => <p key={line}><StatusText text={line} /></p>)}
          </div>
        )}

        {error && <p className="check-trial-error" role="alert">{error}</p>}

        {done
          ? <button type="button" className="check-roll is-success" disabled={!trial.outcome}
            onClick={() => send({ type: "trial:close", characterId: trial.characterId })}>
            {trial.outcome ? "Забрать" : "Подвожу итог…"}
          </button>
          : <button type="button" className={`check-roll${error ? " is-error" : ""}`} aria-busy={waiting} disabled={waiting}
            onClick={() => { if (send({ type: "trial:roll", characterId: trial.characterId })) setWaiting(true); }}>
            {waiting ? "Бросаю…" : `Бросить ${craft ? "ремесло" : "алхимию"}: ${trial.rolls.length + 1} из ${TRIAL_ROLLS}`}
          </button>}
      </div>
    </dialog>
  );
}
