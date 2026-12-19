import { useState } from "react";
import { useStore, type RollMode } from "../store";
import { GameIcon } from "./GameIcon";

const MODES: [RollMode, string][] = [
  ["dis", "Помеха"],
  ["normal", "Обычный"],
  ["adv", "Преимущество"],
];

export function RollLog() {
  const rolls = useStore((s) => s.rolls);
  const mode = useStore((s) => s.rollMode);
  const setMode = useStore((s) => s.setRollMode);
  const clear = useStore((s) => s.clearRolls);
  const doRoll = useStore((s) => s.doRoll);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("1d20");
  const [rollsAtDismissal, setRollsAtDismissal] = useState<typeof rolls>();
  const last = rolls[0];

  if (rollsAtDismissal === rolls) return null;

  return (
    <aside className={"roll-log" + (open ? " open" : "")}>
      <div className="roll-modes">
        {MODES.map(([m, label]) => (
          <button key={m} className={"chip" + (mode === m ? " active" : "")} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
        <button className="chip" onClick={() => setOpen(!open)}>
          {open ? "▾ Свернуть" : `▴ Журнал (${rolls.length})`}
        </button>
        <button
          type="button"
          className="icon-btn roll-dismiss"
          aria-label="Закрыть панель бросков"
          onClick={() => {
            setRollsAtDismissal(rolls);
            setOpen(false);
          }}
        >
          <GameIcon className="btn-icon" name="cancel" />
        </button>
      </div>

      {last && !open && <RollCard key={last.id} e={last} fresh />}

      {open && (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              doRoll("Свой бросок", custom);
            }}
          >
            <input className="text-input" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="2d6+3" />
            <button className="btn">Бросить</button>
          </form>
          <div className="roll-list">
            {rolls.map((e) => (
              <RollCard key={e.id} e={e} />
            ))}
          </div>
          {rolls.length > 0 && (
            <button className="btn btn-ghost" onClick={clear}>
              Очистить журнал
            </button>
          )}
        </>
      )}
    </aside>
  );
}

function RollCard({ e, fresh }: { e: import("@dnd/engine").RollLogEntry; fresh?: boolean }) {
  if (e.note) {
    return (
      <div className={"roll-card roll-note" + (fresh ? " fresh" : "")}>
        <div className="roll-label">{e.who && <span className="roll-actor">{e.who}</span>}{e.label}</div>
      </div>
    );
  }
  const crit = e.natural === 20 ? " crit" : e.natural === 1 ? " fumble" : "";
  return (
    <div className={"roll-card" + crit + (fresh ? " fresh" : "")}>
      <div className="roll-label">{e.who && <span className="roll-actor">{e.who}</span>}{e.label}</div>
      <div className="roll-total">{e.total}</div>
      <div className="roll-breakdown">
        {e.notation} → {e.breakdown}
        {e.natural === 20 && " · КРИТ!"}
        {e.natural === 1 && " · провал"}
      </div>
    </div>
  );
}
