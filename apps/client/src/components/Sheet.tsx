import { useState, type ComponentType } from "react";
import { useActive } from "../store";
import { Header } from "./Header";
import { StatsPanel } from "./StatsPanel";
import { WeaponsTab } from "./WeaponsTab";
import { AbilitiesTab, ClassTab, ConditionsTab, JournalTab, PersonalityTab, SkillTreeTab } from "./OtherTabs";
import { InventoryTab, WarehouseTab } from "./InventoryTab";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";

const TABS: [string, string, GameIconName, ComponentType][] = [
  ["weapons", "Оружие", "broadsword", WeaponsTab],
  ["abilities", "Способности", "spell-book", AbilitiesTab],
  ["personality", "Личность", "drama-masks", PersonalityTab],
  ["class", "Класс", "crossed-swords", ClassTab],
  ["inventory", "Инвентарь", "knapsack", InventoryTab],
  ["warehouse", "Склад", "locked-chest", WarehouseTab],
  ["conditions", "Состояния", "heart-beats", ConditionsTab],
  ["tree", "Дерево навыков", "skills", SkillTreeTab],
  ["journal", "Дневник игрока", "quill-ink", JournalTab],
];

/** Лист персонажа целиком. Показывает активного персонажа или того, что в SheetContext. */
export function Sheet() {
  const [tab, setTab] = useState("weapons");
  const { sheet, c, readOnly } = useActive();
  const tabs = readOnly ? TABS.filter(([id]) => id !== "warehouse") : TABS;
  const Active = (tabs.find((t) => t[0] === tab) ?? tabs[0])[3];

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
              <button key={id} role="tab" aria-selected={tab === id} className={"tab" + (tab === id ? " active" : "")} onClick={() => setTab(id)}>
                <GameIcon name={icon} className="tab-icon" />
                <span className="tab-label">{label}</span>
                {id === "conditions" && c.conditions.length > 0 && <span className="badge">{c.conditions.length}</span>}
              </button>
            ))}
          </div>
          <Active key={c.id} />
        </section>
      </main>
    </>
  );
}
