import { useState, type ComponentType } from "react";
import { activeStatuses } from "@dnd/engine";
import { useActive } from "../store";
import { Header } from "./Header";
import { StatsPanel } from "./StatsPanel";
import { WeaponsTab } from "./WeaponsTab";
import { AbilitiesTab, ClassTab, ConditionsTab, NotesTab, PersonalityTab, SkillTreeTab } from "./OtherTabs";
import { InventoryTab } from "./InventoryTab";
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
  ["home", "Дом", "locked-chest", HomeTab],
  ["conditions", "Состояния", "heart-beats", ConditionsTab],
  ["tree", "Дерево навыков", "skills", SkillTreeTab],
  ["notes", "Заметки", "quill-ink", NotesTab],
];

/** Лист персонажа целиком. Показывает активного персонажа или того, что в SheetContext. */
export function Sheet() {
  const [tab, setTab] = useState("weapons");
  const { sheet, c, readOnly, campaignSheet } = useActive();
  const showHome = useNet((s) => s.status === "online" && (campaignSheet
    ? s.role === "gm"
    : s.role === "player" && s.homeImages !== null && !!s.inventory && Object.hasOwn(s.inventory.bags, c.id)));
  const statusCount = sheet.conditions.length + activeStatuses(c).length;
  const tabs = TABS.filter(([id]) => id !== "home" || (!readOnly && showHome));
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
              <button key={id} role="tab" aria-selected={active === id} className={"tab" + (active === id ? " active" : "")} onClick={() => setTab(id)}>
                <GameIcon name={icon} className="tab-icon" />
                <span className="tab-label">{label}</span>
                {id === "conditions" && statusCount > 0 && <span className="badge">{statusCount}</span>}
              </button>
            ))}
          </div>
          <Active key={c.id} />
        </section>
      </main>
    </>
  );
}
