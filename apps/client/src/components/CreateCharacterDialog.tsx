import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CLASS_PRESETS, classProficiencies } from "@dnd/engine";
import { useStore } from "../store";
import { tokenFrameSrc } from "./CharacterToken";
import "./skill-tree.css";

export function CreateCharacterDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const rs = useStore((s) => s.ruleset);
  const add = useStore((s) => s.addCharacter);
  const [classId, setClassId] = useState("");
  const [proficiencies, setProficiencies] = useState<string[]>([]);
  const { count, skills } = classProficiencies(classId, rs);
  const ready = !!classId && proficiencies.length === count;

  useEffect(() => { dialog.current?.showModal(); }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    if (add(classId, proficiencies)) onClose();
  }

  return (
    <dialog ref={dialog} className="character-create modal" aria-labelledby={title} onCancel={onClose}>
      <form onSubmit={submit}>
        <div className="modal-head"><h3 id={title}>Создание персонажа</h3></div>
        <fieldset className="class-picker">
          <legend>Выберите класс</legend>
          <div className="class-tiles">
            {CLASS_PRESETS.map(({ id, label }) => (
              <label className="class-tile" key={id}>
                <input type="radio" name={title} value={id} checked={classId === id} onChange={() => { setClassId(id); setProficiencies([]); }} />
                <span className="class-tile-content">
                  <img src={tokenFrameSrc(id)} alt="" draggable={false} />
                  <span>{label}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {classId && <>
          <fieldset>
            <legend>Выберите {count} навыка</legend>
            <div className="starter-skills">
              {skills.map(({ id, name }) => {
                const checked = proficiencies.includes(id);
                return (
                  <label key={id}>
                    <input type="checkbox" checked={checked} disabled={!checked && proficiencies.length >= count}
                      onChange={() => setProficiencies((current) => checked ? current.filter((entry) => entry !== id) : [...current, id])} />
                    {name}
                  </label>
                );
              })}
            </div>
            <p className="muted small" aria-live="polite">Выбрано {proficiencies.length} из {count}</p>
          </fieldset>
          <p className="muted small">Первое очко можно потратить в дереве навыков после создания.</p>
        </>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
          <button type="submit" className="btn btn-primary" disabled={!ready}>Создать персонажа</button>
        </div>
      </form>
    </dialog>
  );
}
