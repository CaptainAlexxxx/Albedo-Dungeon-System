import { useEffect, useState } from "react";
import { merchantOffer, type Item } from "@dnd/engine";
import { flushCampaignSheet, useNet } from "../net";
import { useActive } from "../store";
import { act } from "./Adventure";

import "./shop.css";

export async function trade(characterId: string, action: "sell" | "take", itemId: string) {
  const net = useNet.getState(),
    a = net.table?.adventure;
  if (!a?.rights.shop || !a.shop || net.role !== "player") return;
  if (!net.linked.includes(characterId)) {
    useNet.setState({ inventoryError: "Подключите героя к кампании" });
    return;
  }
  if (net.outbox.length || !(await flushCampaignSheet(characterId))) {
    useNet.setState({ inventoryError: "Дождитесь синхронизации сумки" });
    return;
  }
  if (useNet.getState().table?.adventure?.scene !== a.scene) return;
  act({ action, id: "shop", merchant: a.shop, characterId, itemId, bargain: net.bargain });
}
export function Bargain() {
  const bargain = useNet((s) => s.bargain);
  return (
    <label className="row small" title="Бросок d20 с модификатором харизмы меняет цену в пределах 20%">
      <input type="checkbox" checked={bargain} onChange={(e) => useNet.setState({ bargain: e.target.checked })} />
      Торговаться
    </label>
  );
}
export function SellButton({ item }: { item: Item }) {
  const { c } = useActive();
  const allowed = useNet(
    (s) => s.role === "player" && s.linked.includes(c.id) && s.table?.adventure?.rights.shop && s.table.adventure.shop,
  );
  if (!allowed || item.slot) return null;
  const value = merchantOffer(item);
  return (
    <>
      <button
        data-sell
        className="btn merchant-sell"
        disabled={!value}
        onClick={() => void trade(c.id, "sell", item.id)}
      >
        {value ? "Продать · " + value + " зол. за шт." : "Не для продажи"}
      </button>
      <Bargain />
    </>
  );
}
export function TradeRoll() {
  const box = useNet((s) => s.container);
  const roll = box?.roll;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!roll) return;
    setVisible(true);
    const timer = setTimeout(() => {
      setVisible(false);
      if (useNet.getState().container === box) useNet.setState({ container: null });
    }, 2700);
    return () => clearTimeout(timer);
  }, [box, roll]);
  return visible && roll ? (
    <div className="trade-roll">
      <b>{roll.die}</b>Харизма {roll.mod >= 0 ? "+" : ""}
      {roll.mod} · Итог {roll.die + roll.mod}
      <strong>
        {roll.price} зол. · {roll.delta > 0 ? "Выгода " : roll.delta < 0 ? "Потеря " : "Без изменений "}
        {Math.abs(roll.delta)}%
      </strong>
    </div>
  ) : null;
}
