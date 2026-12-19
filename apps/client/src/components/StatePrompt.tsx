import { useEffect, useRef, useState } from "react";
import {
  STATE_GREEN, STATE_ROLLS, applyStateRoll, burnCandle, candleReady, computeSheet, needsStateRoll, rebirth, rebirthsLeft, stateVerdict,
  type Character,
} from "@dnd/engine";
import { useNet } from "../net";
import { useStore } from "../store";
import { useCrit } from "./CritPrompt";
import { GameIcon } from "./GameIcon";
import "./crit-prompt.css";

const ROLL_MS = 900;
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Персонаж игрока упал до 0 HP: окно с бросками 1d6 на состояние. Мастеру не показывается. */
export function StatePrompt() {
  const gm = useNet((s) => s.role === "gm");
  const linked = useNet((s) => s.linked);
  const critOpen = useCrit((s) => s.queue.length > 0);
  // окно остаётся открытым после бросков, хотя судьба персонажа уже решена
  const [rolled, setRolled] = useState<string | null>(null);
  const character = useStore((s) => (rolled ? s.characters[rolled] : undefined) ??
    Object.values(s.characters).find((c) => (c.id === s.activeId || linked.includes(c.id)) && needsStateRoll(c)));
  if (gm || !character || (critOpen && !rolled)) return null;
  return <StateDialog key={character.id} c={character} onRoll={() => setRolled(character.id)} onClose={() => setRolled(null)} />;
}

const CAPTION = ["первый", "второй", "третий"];

function StateDialog({ c, onRoll, onClose }: { c: Character; onRoll: () => void; onClose: () => void }) {
  const { update, doRoll, addNote, ruleset } = useStore.getState();
  // начатая серия продолжается и после перезагрузки страницы
  const [rolls, setRolls] = useState<number[]>(c.stateRolls ?? []);
  const [rolling, setRolling] = useState(false);
  const [face, setFace] = useState(1);
  const [reborn, setReborn] = useState<{ left: number; hp: number } | null>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const lives = rebirthsLeft(c);
  const verdict = rolling ? undefined : stateVerdict(rolls);
  // Свеча меняет исход только у красной тройки
  const canBurn = !rolling && rolls.at(-1) === STATE_GREEN - 1 && c.hp <= 0 && candleReady(c);
  const done = !!reborn || !!verdict;
  // мастер вылечил персонажа посреди серии
  const helped = !done && !rolling && !needsStateRoll(c);

  useEffect(() => actionRef.current?.focus(), [rolls, rolling, reborn]);
  useEffect(() => { if (helped) onClose(); }, [helped, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && done && !canBurn) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [done, canBurn, onClose]);
  useEffect(() => {
    if (!rolling) return;
    const tick = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    const stop = setTimeout(() => setRolling(false), ROLL_MS);
    return () => { clearInterval(tick); clearTimeout(stop); };
  }, [rolling]);

  const roll = () => {
    const entry = doRoll(`Бросок состояния ${rolls.length + 1} из ${STATE_ROLLS}`, "1d6", { character: c });
    if (!entry) return;
    onRoll();
    // бросок сохраняем сразу: закрытая страница не даёт перебросить кость
    update((ch) => applyStateRoll(ch, entry.total), c.id);
    setRolls([...rolls, entry.total]);
    if (!reducedMotion()) setRolling(true);
  };
  const burn = () => {
    let next = rolls;
    update((ch) => { next = burnCandle(ch, rolls); }, c.id);
    addNote("Знак «Свеча»: +1 к броску состояния", { who: c.name });
    setRolls(next);
  };
  const startAgain = () => {
    onRoll();
    update((ch) => rebirth(ch, (next) => computeSheet(next, ruleset).maxHp), c.id);
    const next = useStore.getState().characters[c.id];
    addNote(`Знак «Солнце»: перерождение, HP ${next.hp}`, { who: c.name });
    setReborn({ left: rebirthsLeft(next), hp: next.hp });
  };

  const sun = !!reborn || (lives > 0 && !rolls.length);
  const good = sun || verdict === "alive";
  return (
    <div className="crit-backdrop">
      <section className={`crit-dialog ${good ? "hit" : "miss"}`} role="dialog" aria-modal="true" aria-labelledby="state-title">
        <div className="crit-die" aria-hidden="true">
          <GameIcon className="crit-die-icon" name={sun ? "sun" : verdict === "dead" ? "death-skull" : verdict === "alive" ? "heart-beats" : "perspective-dice-six-faces-random"} />
        </div>
        <h2 id="state-title" className="crit-title">
          {reborn ? "Новая жизнь" : verdict === "alive" ? "Вы живы" : verdict === "dead" ? "Смерть" : "0 HP!"}
        </h2>
        <p className="crit-cause">{c.name}</p>
        {sun ? <>
          <p className="crit-ask">
            {!reborn ? `Знак «Солнце» даёт новую жизнь. Осталось перерождений: ${lives}.`
              : reborn.left ? `Снова 1 HP. Осталось перерождений: ${reborn.left}.` : `Это последняя жизнь, и HP теперь настоящие: ${reborn.hp}.`}
          </p>
          <button ref={actionRef} type="button" className="crit-roll" onClick={reborn ? onClose : startAgain}>
            {reborn ? "Готово" : <><GameIcon className="crit-roll-icon" name="sun" /> Переродиться</>}
          </button>
        </> : <>
          <div className="state-dice">
            {CAPTION.map((caption, i) => {
              const spinning = rolling && i === rolls.length - 1;
              const value = rolls[i];
              const tone = value === undefined || spinning ? "" : value >= STATE_GREEN ? " green" : " red";
              return (
                <div key={caption} className={"state-die" + tone + (spinning ? " rolling" : "")} role="img"
                  aria-label={`${caption} бросок: ${value === undefined || spinning ? "ещё нет" : `${value}, ${value >= STATE_GREEN ? "зелёный" : "красный"}`}`}>
                  {spinning ? face : value ?? ""}
                </div>
              );
            })}
          </div>
          <div className="crit-result" aria-live="polite">
            <p className="crit-ask">
              {canBurn ? "Выпала тройка. Знак «Свеча» добавит +1, и кость станет зелёной."
                : verdict === "alive" ? "Вы лежите с 1 HP и не можете действовать, пока вам не помогут."
                  : verdict === "dead" ? "Две красные кости. Вернуть вас может только воскрешение."
                    : "4 и больше: зелёная, 3 и меньше: красная. Две зелёные спасут, две красные убьют."}
            </p>
            {canBurn && <button ref={actionRef} type="button" className="crit-roll" onClick={burn}>
              <GameIcon className="crit-roll-icon" name="candle-light" /> Зажечь свечу
            </button>}
            {verdict
              ? <button ref={canBurn ? undefined : actionRef} type="button" className={canBurn ? "crit-skip" : "crit-roll"} onClick={onClose}>
                {canBurn ? "Принять смерть" : "Готово"}
              </button>
              : <button ref={canBurn ? undefined : actionRef} type="button" className={canBurn ? "crit-skip" : "crit-roll"} disabled={rolling} onClick={roll}>
                {canBurn ? "Не тратить, бросить дальше" : <><GameIcon className="crit-roll-icon" name="perspective-dice-six-faces-random" /> Бросить {rolling || !rolls.length ? "1d6" : "ещё раз"}</>}
              </button>}
          </div>
        </>}
      </section>
    </div>
  );
}
