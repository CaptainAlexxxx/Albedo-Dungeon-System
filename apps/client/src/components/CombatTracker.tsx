import { useState } from "react";
import type { CombatTrackerState } from "@dnd/engine";
import { requestInitiative, useNet } from "../net";
import { useStore } from "../store";
import { GameIcon } from "./GameIcon";
import "./combat-tracker.css";

export function CombatTracker({ combat, gm, isVisible }: {
  combat: CombatTrackerState;
  gm: boolean;
  isVisible: (tokenId: string) => boolean;
}) {
  const send = useNet((s) => s.send);
  const entries = combat.entries.filter((entry) => !entry.tokenId || gm || isVisible(entry.tokenId));
  const current = entries.find((entry) => entry.id === combat.currentId);

  return (
    <details className="table-hud combat-tracker" open>
      <summary>
        <span>Трекер ходов</span>
        <span className="combat-round">Раунд {combat.round}</span>
      </summary>
      {entries.length ? (
        <ol className="combat-order" aria-label="Очередь по инициативе" tabIndex={0}>
          {entries.map((entry) => (
            <li key={entry.id} aria-current={entry.id === current?.id ? "step" : undefined}>
              <span title={entry.name}>{entry.name}</span>
              <strong title={entry.breakdown} aria-label={`Инициатива ${entry.total}`}>{entry.total}</strong>
            </li>
          ))}
        </ol>
      ) : <p className="combat-empty">Ожидаем броски инициативы.</p>}
      {gm && <div className="combat-controls">
        <button className="btn" disabled={!entries.length} onClick={() => send({
          type: "gm:combatAdvance", id: combat.id, round: combat.round, currentId: combat.currentId,
        })}>{combat.currentId ? "Следующий ход" : "Первый ход"}</button>
        <button className="btn btn-ghost" onClick={() => send({ type: "gm:combatEnd", id: combat.id })}>Завершить бой</button>
      </div>}
    </details>
  );
}

export function InitiativePrompt() {
  const combat = useNet((s) => s.role === "player" ? s.table?.combat : undefined);
  return combat ? <InitiativeNotice key={combat.id} combat={combat} /> : null;
}

function InitiativeNotice({ combat }: { combat: CombatTrackerState }) {
  const linked = useNet((s) => s.linked);
  const characters = useStore((s) => s.characters);
  const activeId = useStore((s) => s.activeId);
  const [chosenId, setChosenId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const available = linked.filter((id) => characters[id]);
  const characterId = [chosenId, activeId, ...available].find((id) => available.includes(id));
  const result = combat.entries.find((entry) => entry.id === combat.yourEntryId);
  if (dismissed) return null;

  async function roll() {
    if (!characterId || pending || result) return;
    setPending(true);
    setError("");
    setError(await requestInitiative(combat.id, characterId) ?? "");
    setPending(false);
  }

  return (
    <section className="initiative-notice" aria-labelledby="initiative-title">
      <GameIcon className="initiative-icon" name="dice-twenty-faces-twenty" />
      <div className="initiative-body">
        <div aria-live="polite">
          <h2 id="initiative-title">{result ? "Ваша инициатива" : "Бросьте на инициативу"}</h2>
          {result && <p className="initiative-result">
            <strong>{result.total}</strong> <span>{result.name}<br />{result.breakdown}</span>
          </p>}
        </div>
        {result ? <button className="btn" onClick={() => setDismissed(true)}>Готово</button> : <>
          {available.length > 1 ? (
            <label className="initiative-character">
              Персонаж
              <select value={characterId} onChange={(e) => setChosenId(e.target.value)} disabled={pending}>
                {available.map((id) => <option key={id} value={id}>{characters[id].name}</option>)}
              </select>
            </label>
          ) : <p className="initiative-caption">{characterId ? characters[characterId].name : "Свяжите лист персонажа с кампанией, чтобы бросить."}</p>}
          {error && <p className="initiative-error" role="alert">{error}</p>}
          <button className="btn btn-primary" disabled={!characterId || pending} onClick={() => void roll()}>
            {pending ? "Бросаем…" : "Бросить"}
          </button>
        </>}
      </div>
    </section>
  );
}
