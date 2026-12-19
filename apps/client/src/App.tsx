import { useEffect, useMemo, useState } from "react";
import { Sheet } from "./components/Sheet";
import { RollLog } from "./components/RollLog";
import { TopBar } from "./components/TopBar";
import { GmView } from "./components/GmView";
import { TableView } from "./components/TableView";
import { ConnectDialog } from "./components/ConnectDialog";
import { PointAwardNotice } from "./components/PointAwardNotice";
import { GearReview } from "./components/GearReview";
import { CritPrompt } from "./components/CritPrompt";
import { StatePrompt } from "./components/StatePrompt";
import { InitiativePrompt } from "./components/CombatTracker";
import { LoreView } from "./components/LoreView";
import { useOriginSync } from "./components/LorePicker";
import { useLibrarySync } from "./components/LibraryDialog";
import { useNet } from "./net";
import { SheetContext, useStore } from "./store";
import { CreateCharacterDialog } from "./components/HeroWizard";

export type View = "sheet" | "world" | "table" | "gm" | "lore";

export function App() {
  const role = useNet((s) => s.role);
  const hasCharacter = useStore((s) => Object.keys(s.characters).length > 0);
  const placement = useNet((s) => s.summonPlacement);
  const gmCharacters = useNet((s) => s.gmCharacters);
  const showLore = useNet((s) => s.role === "gm" || s.inventory !== null || s.loreAccess !== "off" || s.lore.length > 0 || Object.keys(s.localLore).length > 0);
  useOriginSync();
  useLibrarySync();
  const [view, setView] = useState<View>("sheet");
  const [connectOpen, setConnectOpen] = useState(false);
  const [selectedId, selectCharacter] = useState<string | null>(null);
  const roster = useMemo(() => Object.values(gmCharacters).sort((a, b) =>
    a.playerName.localeCompare(b.playerName) || a.character.name.localeCompare(b.character.name),
  ), [gmCharacters]);
  const selected = (selectedId ? gmCharacters[selectedId] : undefined) ?? roster[0];
  const currentId = selected?.character.id;

  useEffect(() => {
    if (role === "gm" && currentId && currentId !== selectedId) selectCharacter(currentId);
  }, [role, currentId, selectedId]);

  // мастер после входа сразу попадает в кампанию; без связи — обратно к листу
  useEffect(() => {
    if (role === "gm" && view === "sheet") setView("gm");
    if (!role && view === "gm") setView("sheet");
    if (role === "player" && view === "gm") setView("sheet");
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (view === "lore" && !showLore) setView("sheet");
  }, [view, showLore]);

  useEffect(() => {
    if (placement && role) setView("table");
    if (placement && !role) useNet.setState({ summonPlacement: null });
  }, [placement, role]);

  // первый запуск: персонажей ещё нет — вместо листа создание персонажа
  let content = hasCharacter ? <Sheet /> : <CreateCharacterDialog />;
  if (view === "table" || view==="world") {
    content = <TableView key={view} global={view==="world"}/>;
  } else if (view === "lore" && showLore) {
    content = <LoreView />;
  } else if (role === "gm") {
    if (view === "gm") {
      content = <GmView characters={roster} current={selected} select={selectCharacter} />;
    } else if (selected) {
      content = <SheetContext.Provider value={{ c: selected.character }}><Sheet asPlayer={selected.playerId} /></SheetContext.Provider>;
    } else {
      content = <div className="empty">В кампании пока нет анкет игроков.</div>;
    }
  }

  return (
    <div className={"app" + ((view === "table" || view==="world") ? " app-table" : "")}>
      <TopBar view={view} setView={setView} showLore={showLore} onConnect={() => setConnectOpen(true)} />
      {content}
      <RollLog />
      <PointAwardNotice />
      <GearReview />
      <CritPrompt />
      <StatePrompt />
      <InitiativePrompt />
      {connectOpen && <ConnectDialog onClose={() => setConnectOpen(false)} />}
    </div>
  );
}
