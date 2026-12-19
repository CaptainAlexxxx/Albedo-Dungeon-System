import { useEffect, useState } from "react";
import { stores, arrangeInventory, itemSize } from "@dnd/engine";
import { useNet } from "../net";
import { useActive } from "../store";
import { InventoryGrid, ItemDetails } from "./InventoryTab";
import { Bargain, trade } from "./Trade";
import { act } from "./Adventure";

export function ShopTab() {
  const { c } = useActive();
  const gm = useNet((s) => s.role === "gm");
  const linked = useNet((s) => s.linked.includes(c.id));
  const a = useNet((s) => s.table?.adventure);
  const error = useNet((s) => s.inventoryError);
  const [id, select] = useState("");
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!gm && linked && a?.shop) act({ action: "open", characterId: c.id, id: "shop" });
  }, [gm, linked, c.id, a?.scene, a?.shop]);
  if (!a?.shop) return null;
  if (!gm && !linked) return <p className="alert">Подключите этого героя к кампании для торговли.</p>;
  const stock = a.stock ?? [],
    item = stock.find((i) => i.id === id) ?? stock[0];
  const goods = arrangeInventory(
    [],
    stock.map((i, index) => ({ ...i, position: { x: (index % 7) * 2, y: Math.floor(index / 7) * 2 } })),
  ).stash;
  const rows = Math.max(3, ...goods.map((i) => i.position.y + itemSize(i).height));
  const buy = (key: string) => {
    if (stock.some((i) => i.id === key)) void trade(c.id, "take", key);
  };
  return (
    <div className="storefront">
      <div className="row">
        <h3>{stores[a.shop]}</h3>
        <span>{gm ? "Осмотр мастера" : c.gold + " зол."}</span>
        {!gm && <Bargain />}
      </div>
      <div className="wares">
        <InventoryGrid
          items={goods}
          rows={rows}
          label={stores[a.shop]}
          selected={item?.id ?? null}
          select={select}
          hover={null}
          merchant={gm ? "preview" : "buy"}
        />
      </div>
      {item ? (
        <div className="card ware-detail">
          <strong>
            {item.price} зол. за шт. · В наличии {item.qty}
          </strong>
          {!gm && (
            <button
              className={"btn btn-primary checkout" + (over ? " over" : "")}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                buy(e.dataTransfer.getData("application/dnd-ware"));
              }}
              onClick={() => buy(item.id)}
            >
              Купить в инвентарь · {item.price} зол.
            </button>
          )}
          {!gm && (
            <small className="muted">
              Перетащите товар на кнопку или вкладку «Инвентарь». Можно и просто нажать кнопку. Торг по харизме меняет
              цену до ±20%. Продажа доступна в инвентаре.
            </small>
          )}
          {error && <div className="alert">{error}</div>}
          <ItemDetails item={item} reveal={gm} />
        </div>
      ) : (
        <p className="muted">Товары закончились</p>
      )}
    </div>
  );
}
