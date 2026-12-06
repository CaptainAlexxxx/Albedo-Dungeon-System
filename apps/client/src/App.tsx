import { useEffect, useState } from "react";
import { Sheet } from "./components/Sheet";
import { RollLog } from "./components/RollLog";
import { TopBar } from "./components/TopBar";
import { GmView } from "./components/GmView";
import { TableView } from "./components/TableView";
import { ConnectDialog } from "./components/ConnectDialog";
import { useNet } from "./net";

export type View = "sheet" | "table" | "gm";

export function App() {
  const role = useNet((s) => s.role);
  const [view, setView] = useState<View>("sheet");
  const [connectOpen, setConnectOpen] = useState(false);

  // мастер после входа сразу попадает в кампанию; без связи — обратно к листу
  useEffect(() => {
    if (role === "gm" && view === "sheet") setView("gm");
    if (!role) setView("sheet");
    if (role === "player" && view === "gm") setView("sheet");
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={"app" + (view === "table" ? " app-table" : "")}>
      <TopBar view={view} setView={setView} onConnect={() => setConnectOpen(true)} />
      {view === "gm" && role === "gm" ? <GmView /> : view === "table" && role ? <TableView /> : <Sheet />}
      <RollLog />
      {connectOpen && <ConnectDialog onClose={() => setConnectOpen(false)} />}
    </div>
  );
}
