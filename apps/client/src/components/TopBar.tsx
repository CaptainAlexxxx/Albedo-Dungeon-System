import { useRef } from "react";
import type { Character } from "@dnd/engine";
import { useActive, useStore } from "../store";
import { pendingIds, useNet } from "../net";
import { StatusDot } from "./ConnectDialog";
import type { View } from "../App";

export function TopBar(props: { view: View; setView: (v: View) => void; onConnect: () => void }) {
  const { c, edit } = useActive();
  const role = useNet((s) => s.role);
  const status = useNet((s) => s.status);
  const campaignName = useNet((s) => s.campaignName);
  const autoConnect = useNet((s) => s.autoConnect);
  useStore((s) => s.characters);
  useNet((s) => s.acked);
  const pending = role === "gm" ? 0 : pendingIds().length;
  const characters = useStore((s) => s.characters);
  const select = useStore((s) => s.select);
  const add = useStore((s) => s.addCharacter);
  const del = useStore((s) => s.deleteCharacter);
  const importChar = useStore((s) => s.importCharacter);
  const setEdit = useStore((s) => s.setEditMode);
  const fileRef = useRef<HTMLInputElement>(null);

  const exportJson = () => {
    const bags = useNet.getState().inventory?.bags;
    const character = bags && Object.hasOwn(bags, c.id) ? { ...c, inventory: bags[c.id], stash: undefined } : c;
    const blob = new Blob([JSON.stringify(character, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${c.name || "character"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <nav className="topbar">
      {role && (
        <div className="segmented segmented-inline">
          <button className={props.view === "sheet" ? "active" : ""} onClick={() => props.setView("sheet")}>
            Лист
          </button>
          <button className={props.view === "table" ? "active" : ""} onClick={() => props.setView("table")}>
            Стол
          </button>
          {role === "gm" && (
            <button className={props.view === "gm" ? "active" : ""} onClick={() => props.setView("gm")}>
              Кампания
            </button>
          )}
        </div>
      )}
      <button className="btn conn-btn" onClick={props.onConnect} title="Подключение к мастеру">
        <StatusDot /> {status === "online" ? campaignName || "Онлайн" : status === "connecting" ? "Подключаюсь…" : status === "error" && autoConnect ? "Нет связи…" : "Подключиться"}
        {pending > 0 && <span className="chip" title="Изменения ждут отправки мастеру">⟳ {pending}</span>}
      </button>
      {props.view === "sheet" && role !== "gm" && (<>
      <select className="char-select" value={c.id} onChange={(e) => select(e.target.value)}>
        {Object.values(characters).map((ch) => (
          <option key={ch.id} value={ch.id}>
            {ch.name}
          </option>
        ))}
      </select>
      <button className="btn" onClick={add}>
        + Новый
      </button>
      <div className="spacer" />
      <button className="btn" onClick={exportJson} title="Сохранить анкету в файл (резервная копия)">
        Экспорт
      </button>
      <button className="btn" onClick={() => fileRef.current?.click()} title="Загрузить анкету из файла">
        Импорт
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            const data = JSON.parse(await f.text()) as Character;
            if (!data.id || !data.attributes) throw new Error("Это не похоже на анкету");
            importChar(data);
          } catch (err) {
            alert("Не удалось импортировать: " + (err as Error).message);
          }
        }}
      />
      {edit && (
        <button
          className="btn btn-danger"
          onClick={() => {
            if (confirm(`Удалить персонажа «${c.name}»? Это нельзя отменить.`)) del(c.id);
          }}
        >
          Удалить
        </button>
      )}
      <button className={"btn " + (edit ? "btn-ok" : "btn-primary")} onClick={() => setEdit(!edit)}>
        {edit ? "✓ Готово" : "✎ Редактировать"}
      </button>
      </>)}
    </nav>
  );
}
