import { useRef, useState } from "react";
import type { Character } from "@dnd/engine";
import { useActive, useStore } from "../store";
import { pendingIds, personalBag, useNet } from "../net";
import { StatusDot } from "./ConnectDialog";
import type { View } from "../App";
import { GameIcon } from "./GameIcon";
import { SkillLibrary } from "./SkillLibrary";
import { StatusLibrary } from "./StatusLibrary";
import { ItemLibrary } from "./ItemLibrary";
import { EnemyLibrary } from "./EnemyLibrary";
import { CreateCharacterDialog } from "./HeroWizard";

export function TopBar(props: { view: View; setView: (v: View) => void; showLore: boolean; onConnect: () => void }) {
  const { c, edit } = useActive();
  const cached=useNet(s=>!!s.table);
  const role = useNet((s) => s.role);
  const status = useNet((s) => s.status);
  const campaignName = useNet((s) => s.campaignName);
  const autoConnect = useNet((s) => s.autoConnect);
  const offlineError = useNet((s) => s.offlineError);
  useStore((s) => s.characters);
  useNet((s) => s.acked);
  const pending = role === "gm" ? 0 : pendingIds().length;
  const characters = useStore((s) => s.characters);
  const hasCharacter = Object.keys(characters).length > 0;
  const select = useStore((s) => s.select);
  const [creating, setCreating] = useState(false);
  const del = useStore((s) => s.deleteCharacter);
  const importChar = useStore((s) => s.importCharacter);
  const setEdit = useStore((s) => s.setEditMode);
  const fileRef = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState<"skills" | "statuses" | "items" | "enemies" | null>(null);

  const exportJson = () => {
    const bag = personalBag(useNet.getState(), c.id);
    const character = bag ? { ...c, inventory: bag, stash: undefined } : c;
    const blob = new Blob([JSON.stringify(character, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${c.name || "character"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <nav className="topbar">
      <GameIcon className="site-logo" name="laurels" />
      {(role || cached || props.showLore) && (
        <div className="segmented segmented-inline">
          <button className={props.view === "sheet" ? "active" : ""} onClick={() => props.setView("sheet")}>
            Лист
          </button>
          {(role||cached)&&<button className={props.view==="world"?"active":""} onClick={()=>props.setView("world")}>Карта</button>}
          {(role||cached) && <button className={props.view === "table" ? "active" : ""} onClick={() => props.setView("table")}>
            Стол
          </button>}
          {role === "gm" && (
            <button className={props.view === "gm" ? "active" : ""} onClick={() => props.setView("gm")}>
              Кампания
            </button>
          )}
          {props.showLore && (
            <button className={props.view === "lore" ? "active" : ""} onClick={() => props.setView("lore")}>
              Редакторы
            </button>
          )}
        </div>
      )}
      <button className="btn conn-btn" onClick={props.onConnect} title="Подключение к мастеру">
        <StatusDot /> {status === "online" ? campaignName || "Онлайн" : status === "connecting" ? "Подключаюсь…" : status === "error" && autoConnect ? "Нет связи…" : "Подключиться"}
        {pending > 0 && <span className="chip" title="Изменения ждут отправки мастеру">⟳ {pending}</span>}
      </button>
      {offlineError && <span className="small" role="alert">{offlineError}</span>}
      {role === "gm" && <>
        <button type="button" className="btn lib-open" onClick={() => setLibrary("skills")}>
          <GameIcon className="btn-icon" name="book-cover" /> Навыки
        </button>
        <button type="button" className="btn lib-open" onClick={() => setLibrary("statuses")}>
          <GameIcon className="btn-icon" name="beams-aura" /> Эффекты
        </button>
        <button type="button" className="btn lib-open" onClick={() => setLibrary("items")}>
          <GameIcon className="btn-icon" name="knapsack" /> Предметы
        </button>
        <button type="button" className="btn lib-open" onClick={() => setLibrary("enemies")}>
          <GameIcon className="btn-icon" name="hood" /> Противники
        </button>
      </>}
      {library === "skills" && <SkillLibrary manage onClose={() => setLibrary(null)} />}
      {library === "statuses" && <StatusLibrary manage onClose={() => setLibrary(null)} />}
      {library === "items" && <ItemLibrary onClose={() => setLibrary(null)} />}
      {role === "gm" && library === "enemies" && <EnemyLibrary onClose={() => setLibrary(null)} />}
      {props.view === "sheet" && role !== "gm" && (<>
      {hasCharacter && <><select className="char-select" value={c.id} onChange={(e) => select(e.target.value)}>
        {Object.values(characters).map((ch) => (
          <option key={ch.id} value={ch.id}>
            {ch.name}
          </option>
        ))}
      </select>
      <button className="btn" onClick={() => setCreating(true)}>
        + Новый
      </button>
      {creating && <CreateCharacterDialog onClose={() => setCreating(false)} />}</>}
      <div className="spacer" />
      {hasCharacter && <button className="btn" onClick={exportJson} title="Сохранить анкету в файл (резервная копия)">
        Экспорт
      </button>}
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
      {hasCharacter && <button className={"btn " + (edit ? "btn-ok" : "btn-primary")} onClick={() => setEdit(!edit)}>
        {edit ? "✓ Готово" : "✎ Редактировать"}
      </button>}
      </>)}
    </nav>
  );
}
