import type { SpellProcedure } from "@dnd/engine";
import { useNet } from "../net";
import { Field } from "./common";
import { useLibrary } from "./LibraryDialog";

export function SpellProcedureFields({ procedure, id, name, choice, message, setChoice, setMessage }: {
  procedure: SpellProcedure;
  id: string;
  name: string;
  choice: string;
  message: string;
  setChoice: (value: string) => void;
  setMessage: (value: string) => void;
}) {
  const selected = useNet((s) => s.spellPoint?.id === id ? s.spellPoint : null);
  const statuses = useLibrary("statuses");
  if (procedure.kind === "teleport" || procedure.kind === "zone") return <Field label="Точка на карте">
    <button type="button" className="btn" onClick={() => useNet.setState({ spellPoint: { id, name } })}>
      {selected?.point ? "Выбрать другую точку" : selected ? "Нажми на точку на столе" : "Выбрать точку"}
    </button>
    {selected?.point && <span className="small">{Math.round(selected.point.x)}, {Math.round(selected.point.y)}</span>}
  </Field>;
  if (procedure.kind === "conjure") return null;
  if (procedure.kind === "dispel") return <Field label="Название снимаемого эффекта">
    <input value={choice} maxLength={120} onChange={(event) => setChoice(event.target.value)} />
  </Field>;
  if (procedure.kind === "message") return <Field label="Послание">
    <input value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} />
  </Field>;
  return <>
    <Field label="Результат мастера">
      <textarea rows={2} placeholder={procedure.instruction} value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} />
    </Field>
    <Field label="Эффект из библиотеки">
      <select value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Без шаблона</option>
        {statuses.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </Field>
  </>;
}
