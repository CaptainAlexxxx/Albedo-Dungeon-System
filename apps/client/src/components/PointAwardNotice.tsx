import type { PointAwardAmount } from "@dnd/engine";
import { useNet } from "../net";

const AMOUNTS: PointAwardAmount[] = [0, 1, 2, 3];

export function PointAwardNotice() {
  const role = useNet((s) => s.role);
  const awards = useNet((s) => s.pointAwards);
  const send = useNet((s) => s.send);
  const award = awards[0];
  if (role !== "gm" || !award) return null;

  return (
    <aside className="point-award">
      <div role="status">
        <strong>{award.characterName} · {award.playerName}</strong>
        <p>{award.label} · Итог {award.total}</p>
        <p>Предлагается начислить {award.suggested} {award.pointType}</p>
      </div>
      <div className="row" role="group" aria-label={`Начислить ${award.pointType}`}>
        {AMOUNTS.map((amount) => (
          <button key={amount} type="button" className={`btn${amount === award.suggested ? " btn-primary" : ""}`}
            onClick={() => send({ type: "gm:pointAward", rollId: award.rollId, amount })}>
            {amount}
          </button>
        ))}
        {awards.length > 1 && <span className="muted small">В очереди ещё {awards.length - 1}</span>}
      </div>
    </aside>
  );
}
