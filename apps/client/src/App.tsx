import { useEffect, useMemo, useState } from "react";
import { Sheet } from "./components/Sheet";
import { RollLog } from "./components/RollLog";
import { TopBar } from "./components/TopBar";
import { GmView } from "./components/GmView";
import { TableView } from "./components/TableView";
import { ConnectDialog } from "./components/ConnectDialog";
import { useNet } from "./net";
import { SheetContext } from "./store";

export type View = "sheet" | "table" | "gm";

export function App() {
  const role = useNet((s) => s.role);
  const gmCharacters = useNet((s) => s.gmCharacters);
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
    if (!role) setView("sheet");
    if (role === "player" && view === "gm") setView("sheet");
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  let content = <Sheet />;
  if (view === "table" && role) {
    content = <TableView />;
  } else if (role === "gm") {
    if (view === "gm") {
      content = <GmView characters={roster} current={selected} select={selectCharacter} />;
    } else if (selected) {
      content = <SheetContext.Provider value={{ c: selected.character }}><Sheet /></SheetContext.Provider>;
    } else {
      content = <div className="empty">В кампании пока нет анкет игроков.</div>;
    }
  }

  return (
    <div className={"app" + (view === "table" ? " app-table" : "")}>
      <TopBar view={view} setView={setView} onConnect={() => setConnectOpen(true)} />
      {content}
      {view !== "table" && <footer className="app-credits">
        Иконки: <a href="https://game-icons.net" target="_blank" rel="noreferrer">game-icons.net</a> (Lorc, Delapouite и другие авторы), лицензия{" "}
        <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>
      </footer>}
      <RollLog />
      {connectOpen && <ConnectDialog onClose={() => setConnectOpen(false)} />}
    </div>
  );
}
