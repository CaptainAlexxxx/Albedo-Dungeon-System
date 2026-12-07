import { useState, type ComponentType } from "react";
import { useActive } from "../store";
import { Header } from "./Header";
import { StatsPanel } from "./StatsPanel";
import { WeaponsTab } from "./WeaponsTab";
import { AbilitiesTab, ClassTab, ConditionsTab, JournalTab, PersonalityTab, SkillTreeTab } from "./OtherTabs";
import { InventoryTab, WarehouseTab } from "./InventoryTab";

const TABS: [string, string, ComponentType][] = [
  ["weapons", "Оружие", WeaponsTab],
  ["abilities", "Способности", AbilitiesTab],
  ["personality", "Личность", PersonalityTab],
  ["class", "Класс", ClassTab],
  ["inventory", "Инвентарь", InventoryTab],
  ["warehouse", "Склад", WarehouseTab],
  ["conditions", "Состояния", ConditionsTab],
  ["tree", "Дерево навыков", SkillTreeTab],
  ["journal", "Дневник игрока", JournalTab],
];

/** Лист персонажа целиком. Показывает активного персонажа или того, что в SheetContext. */
export function Sheet() {
  const [tab, setTab] = useState("weapons");
  const { sheet, c, readOnly } = useActive();
  const tabs = readOnly ? TABS.filter(([id]) => id !== "warehouse") : TABS;
  const Active = (tabs.find((t) => t[0] === tab) ?? tabs[0])[2];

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
          <div className="tabs">
            {tabs.map(([id, label]) => (
              <button key={id} className={"tab" + (tab === id ? " active" : "")} onClick={() => setTab(id)}>
                {label}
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
