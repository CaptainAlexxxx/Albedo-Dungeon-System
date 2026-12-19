import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { CRIT_KINDS, CRIT_RANGES, critKind, critOutcome, fighterCriticalThreshold, type Character, type CritKind, type CritRange, type RollLogEntry } from "@dnd/engine";
import { useStore } from "../store";
import type { GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";
import "./crit-prompt.css";

interface CritRequest {
  id: number;
  kind: CritKind;
  range: CritRange;
  /** что вызвало крит, напр. «Выпад (Кинжал): атака» */
  label: string;
  character?: Character;
}

export const useCrit = create<{ queue: CritRequest[] }>(() => ({ queue: [] }));
let nextId = 1;

/** Если бросок — натуральные 1 или 20, просим игрока бросить по таблице критов. */
export function promptCrit(entry: RollLogEntry | null, range: CritRange, character?: Character, weapon = true) {
  const kind = critKind(entry?.natural, weapon && character ? fighterCriticalThreshold(character) : 20);
  if (!entry || !kind) return;
  const request = { id: nextId++, kind, range, label: entry.label, character };
  useCrit.setState((state) => ({ queue: [...state.queue, request] }));
}

const ROLL_MS = 900;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function CritPrompt() {
  const request = useCrit((s) => s.queue[0]);
  if (!request) return null;
  // key: новый крит начинает попап заново
  return <CritDialog key={request.id} request={request} />;
}

function CritDialog({ request }: { request: CritRequest }) {
  const doRoll = useStore((s) => s.doRoll);
  const [range, setRange] = useState(request.range);
  const [result, setResult] = useState<number | null>(null);
  const [face, setFace] = useState<number | null>(null);
  const rollRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const close = () => useCrit.setState((state) => ({ queue: state.queue.filter((entry) => entry.id !== request.id) }));
  const hit = request.kind === "hit";
  const rolling = result !== null && face !== result;
  const outcome = result !== null && !rolling ? critOutcome(request.kind, range, result) : null;

  useEffect(() => rollRef.current?.focus(), []);
  useEffect(() => { if (outcome) doneRef.current?.focus(); }, [outcome]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !rolling) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rolling]);

  // кубик «катится»: мелькают грани, потом встаёт на выпавшее значение
  useEffect(() => {
    if (result === null) return;
    if (reducedMotion()) return setFace(result);
    const tick = setInterval(() => setFace(1 + Math.floor(Math.random() * 20)), 70);
    const stop = setTimeout(() => { clearInterval(tick); setFace(result); }, ROLL_MS);
    return () => { clearInterval(tick); clearTimeout(stop); };
  }, [result]);

  const rollTable = () => {
    const d = 1 + Math.floor(Math.random() * 20);
    const row = critOutcome(request.kind, range, d);
    // бросок фиксируем числом, чтобы в журнале и у мастера был тот же результат
    doRoll(`${CRIT_KINDS[request.kind]} (${CRIT_RANGES[range]}): ${row.title}`, String(d), { character: request.character });
    setResult(d);
  };

  return (
    <div className="crit-backdrop" onClick={(e) => { if (e.target === e.currentTarget && result !== null && !rolling) close(); }}>
      <section className={`crit-dialog ${request.kind}`} role="dialog" aria-modal="true" aria-labelledby="crit-title">
        <div className="crit-die" aria-hidden="true">
          <GameIcon className="crit-die-icon" name={hit ? "dice-twenty-faces-twenty" : "dice-twenty-faces-one"} />
        </div>
        <h2 id="crit-title" className="crit-title">{CRIT_KINDS[request.kind]}!</h2>
        <p className="crit-cause">{request.label}</p>

        {result === null ? <>
          <p className="crit-ask">Брось d20 ещё раз: таблица решит, что случилось.</p>
          <div className="crit-range" role="radiogroup" aria-label="Таблица">
            {(Object.keys(CRIT_RANGES) as CritRange[]).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={range === r}
                className={"crit-range-btn" + (range === r ? " active" : "")} onClick={() => setRange(r)}>
                {r === "melee" ? "Ближний бой" : "Дальний бой"}
              </button>
            ))}
          </div>
          <button ref={rollRef} type="button" className="crit-roll" onClick={rollTable}>
            <GameIcon className="crit-roll-icon" name="dice-twenty-faces-twenty" /> Бросить d20
          </button>
          <button type="button" className="crit-skip" onClick={close}>Пропустить</button>
        </> : <>
          <div className={"crit-face" + (rolling ? " rolling" : " landed")} aria-hidden={rolling}>
            <span className="crit-face-num">{face ?? result}</span>
          </div>
          <div className="crit-result" aria-live="polite">
            {outcome && <>
              <div className="crit-outcome-head">
                <GameIcon className="crit-outcome-icon" name={outcome.icon as GameIconName} />
                <h3 className="crit-outcome-title">{outcome.title}</h3>
              </div>
              <p className="crit-outcome-text">{outcome.text}</p>
              <p className="crit-outcome-range">
                {outcome.from === outcome.to ? outcome.from : `${outcome.from}–${outcome.to}`} по таблице, {CRIT_RANGES[range]}
              </p>
              <button ref={doneRef} type="button" className="crit-roll" onClick={close}>Готово</button>
            </>}
          </div>
        </>}
      </section>
    </div>
  );
}
