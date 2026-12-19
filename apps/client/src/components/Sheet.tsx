import { useState, type ComponentType } from "react";
import { activeStatuses } from "@dnd/engine";
import { useActive } from "../store";
import { Header } from "./Header";
import { StatsPanel } from "./StatsPanel";
import { WeaponsTab } from "./WeaponsTab";
import { AbilitiesTab, ClassTab, EffectsTab, NotesTab, PersonalityTab } from "./OtherTabs";
import { activeConditions } from "./ConditionIcons";
import { SkillTreeTab } from "./SkillTreeTab";
import { InventoryTab } from "./InventoryTab";
import { ShopTab } from "./ShopTab";
import { TradeRoll,trade } from "./Trade";
import { HomeTab } from "./HomeTab";
import { useNet } from "../net";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";

const TABS: [string, string, GameIconName, ComponentType][] = [
  ["weapons", "Оружие", "broadsword", WeaponsTab],
  ["abilities", "Способности", "spell-book", AbilitiesTab],
  ["personality", "Личность", "drama-masks", PersonalityTab],
  ["class", "Класс", "crossed-swords", ClassTab],
  ["inventory", "Инвентарь", "knapsack", InventoryTab],
  ["home", "Дом", "house", HomeTab],
  ["shop","Магазин","two-coins",ShopTab],
  ["effects", "Эффекты", "beams-aura", EffectsTab],
  ["tree", "Дерево навыков", "skills", SkillTreeTab],
  ["notes", "Заметки", "quill-ink", NotesTab],
];

/**
 * Лист персонажа целиком. Показывает активного персонажа или того, что в SheetContext.
 * `asPlayer` — id игрока: мастер видит лист так, как его видит этот игрок (например, без дома, если доступа нет).
 */
export function Sheet({ asPlayer }: { asPlayer?: string } = {}) {
  const shop=useNet(s=>!!s.table?.adventure?.shop&&(s.role==="gm"||!!s.table.adventure.rights.shop));
  const [tab, setTab] = useState("weapons");
  const { sheet, c, rs, readOnly, campaignSheet } = useActive();
  const showHome = useNet((s) => !campaignSheet ||
    (s.status === "online" && s.role === "gm" && (asPlayer === undefined || s.homeAccess.includes(asPlayer))));
  const statusCount = activeConditions(sheet, rs).length + activeStatuses(c).length;
  const tabs = TABS.filter(([id]) => id==="shop"?shop&&!readOnly:id !== "home" || (!readOnly && showHome));
  const [active, , , Active] = tabs.find(([id]) => id === tab) ??
    tabs.find(([id]) => id === "inventory") ?? tabs[0];

  return (
    <>
      <Header />
      {sheet.errors.length > 0 && (
        <div className="formula-errors">
          Ошибки в формулах правил:
          <ul>
            {sheet.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <main className="sheet-main">
        <StatsPanel />
        <section className="tabs-panel">
          <div className="tabs" role="tablist">
            {tabs.map(([id, label, icon]) => (
              <button key={id} role="tab"
                onDragOver={id==="inventory"&&active==="shop"?e=>e.preventDefault():undefined}
                onDrop={id==="inventory"&&active==="shop"?e=>{
                  e.preventDefault();
                  const key=e.dataTransfer.getData("application/dnd-ware");
                  if(useNet.getState().table?.adventure?.stock?.some(i=>i.id===key))void trade(c.id,"take",key);
                }:undefined} aria-selected={active === id} className={"tab" + (active === id ? " active" : "")} onClick={() => setTab(id)}>
                <GameIcon name={icon} className="tab-icon" />
                <span className="tab-label">{label}</span>
                {id === "effects" && statusCount > 0 && <span className="badge">{statusCount}</span>}
              </button>
            ))}
          </div>
          <Active key={c.id}/>
          <TradeRoll/>
        </section>
      </main>
    </>
  );
}
