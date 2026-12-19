import { useState } from "react";
import type { GearRoll, Item } from "@dnd/engine";
import { useNet } from "../net";
import { GameIcon } from "./GameIcon";
import { GearEditor } from "./GearEditor";

/**
 * Легендарка с камня создания: мастер проверяет и правит её, прежде чем она попадёт к игроку.
 * Окно можно отложить — тогда остаётся кнопка с очередью.
 */
export function GearReview() {
  const role = useNet((s) => s.role);
  const pending = useNet((s) => s.gmGearPending);
  const [postponed, setPostponed] = useState<string | null>(null);
  if (role !== "gm" || !pending.length) return null;
  const entry = pending[0];
  if (postponed === entry.id) {
    return <button type="button" className="btn btn-primary gear-review-chip" onClick={() => setPostponed(null)}>
      <GameIcon className="btn-icon" name="cursed-star" /> Ждут проверки легендарки: {pending.length}
    </button>;
  }
  return <GearEditor key={entry.id} item={entry.item as Item & { gear: GearRoll }}
    title={`Легендарка для «${entry.characterName}»: проверь перед выдачей${pending.length > 1 ? ` (ещё ${pending.length - 1})` : ""}`}
    saveLabel="Выдать игроку" onCancel={() => setPostponed(entry.id)}
    onSave={(item) => {
      useNet.setState({ inventoryError: "" });
      useNet.getState().send({ type: "gm:resolveGear", pendingId: entry.id, item });
    }} />;
}
