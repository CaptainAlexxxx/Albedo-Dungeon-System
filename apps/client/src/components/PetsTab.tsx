import { useState } from "react";
import { PET_RANGE, SUMMON_TOKEN_COLORS, uid, type Pet, type SummonAppearance } from "@dnd/engine";
import { useNet } from "../net";
import { useActive, useUpdate } from "../store";
import { ActionEditor, newSummonSkill, type ActionSource } from "./ActionCard";
import { Field, NumInput, TextInput } from "./common";
import { GameIcon } from "./GameIcon";
import { PortraitEditor } from "./PortraitEditor";
import { SummonToken } from "./SummonToken";

const SOURCE: ActionSource = { attackBonus: 0, dice: "" };

function newPet(): Pet {
  return { id: uid(), name: "Питомец", hp: 10, ac: 10, mp: 0, speed: 6, appearance: { frame: "plain_ring_1" }, skill: newSummonSkill("Укус") };
}

function PetCard({ pet, onChange, onDelete }: {
  pet: Pet;
  onChange: (fn: (x: Pet) => void) => void;
  onDelete: () => void;
}) {
  const { c } = useActive();
  const status = useNet((s) => s.status);
  const table = useNet((s) => s.table);
  const [open, setOpen] = useState(false);
  const [editToken, setEditToken] = useState(false);
  const color = pet.appearance?.color ?? SUMMON_TOKEN_COLORS.pet;
  const blocked =
    status !== "online" ? "Подключись к мастеру." :
    !c.turn ? "Начни бой." :
    !table?.tokens.some((token) => token.characterId === c.id) ? "Поставь токен владельца на стол." : null;

  const release = () => {
    const existing = table?.tokens.find((token) => token.summon?.kind === "pet" && token.summon.ownerCharacterId === c.id);
    if (existing && !window.confirm(`Убрать со стола «${existing.name}» и выпустить «${pet.name}»?`)) return;
    useNet.setState({ summonPlacement: { characterId: c.id, petId: pet.id, name: pet.name, range: PET_RANGE, replaceId: existing?.id } });
  };

  return (
    <div className="action-card pet-card">
      <div className="action-head">
        <span className="pet-portrait">
          <SummonToken appearance={pet.appearance ?? { frame: "plain_ring_1" }} name={pet.name} color={color} />
        </span>
        <div className="pet-title">
          <b className="action-name">{pet.name || "Без имени"}</b>
          <span className="muted small">
            {pet.hp} HP · КД {pet.ac}{pet.mp ? ` · ${pet.mp} маны` : ""} · {pet.speed} м · {pet.skill.name || "Навык"}
          </span>
        </div>
        <button className={"btn action-tune" + (open ? " active" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Готово" : "Настроить"}
        </button>
        <button className="btn action-use" disabled={!!blocked} title={blocked ?? `Выпустить на стол рядом с владельцем (до ${PET_RANGE} м)`}
          onClick={release}>
          <GameIcon className="btn-icon" name="paw" /> Выпустить
        </button>
      </div>
      {pet.skill.note && <p className="muted small">{pet.skill.note}</p>}
      {open && <>
        <div className="row summon-appearance-row">
          <button type="button" className="btn" onClick={() => setEditToken(true)}>Картинка питомца</button>
        </div>
        {editToken && (
          <PortraitEditor summon={{
            name: pet.name,
            initial: pet.appearance ?? { frame: "plain_ring_1" },
            defaultColor: SUMMON_TOKEN_COLORS.pet,
          }} onClose={() => setEditToken(false)} onSave={(appearance: SummonAppearance) => {
            onChange((x) => { x.appearance = appearance; });
            setEditToken(false);
          }} />
        )}
        <div className="edit-grid">
          <Field label="Имя"><TextInput value={pet.name} onChange={(v) => onChange((x) => { x.name = v; })} /></Field>
          <Field label="HP"><NumInput value={pet.hp} min={1} onChange={(v) => onChange((x) => { x.hp = v; })} /></Field>
          <Field label="КД"><NumInput value={pet.ac} min={0} max={100} onChange={(v) => onChange((x) => { x.ac = v; })} /></Field>
          <Field label="Мана"><NumInput value={pet.mp} min={0} onChange={(v) => onChange((x) => { x.mp = v; })} /></Field>
          <Field label="Скорость, м"><NumInput value={pet.speed} min={0} decimal onChange={(v) => onChange((x) => { x.speed = v; })} /></Field>
        </div>
        <details open><summary>Способность · {pet.skill.name || "без названия"}</summary>
          <ActionEditor a={pet.skill} source={SOURCE} kind="ability" summon="familiar"
            onChange={(fn) => onChange((x) => fn(x.skill))} />
        </details>
        <div className="row">
          <button className="btn btn-danger" onClick={() => {
            if (window.confirm(`Удалить питомца «${pet.name}»?`)) onDelete();
          }}>Удалить питомца</button>
        </div>
      </>}
    </div>
  );
}

/** Питомцы дома: заводят игрок или мастер, на стол выходят как фамильяр с одним навыком. */
export function HomePets() {
  const { c } = useActive();
  const update = useUpdate();
  const pets = c.pets ?? [];
  const change = (id: string, fn: (x: Pet) => void) => update((x) => {
    const pet = x.pets?.find((entry) => entry.id === id);
    if (pet) fn(pet);
  });

  return (
    <div className="tab-body">
      {pets.length === 0 && <div className="empty">Питомцев пока нет.</div>}
      {pets.map((pet) => (
        <PetCard key={pet.id} pet={pet} onChange={(fn) => change(pet.id, fn)}
          onDelete={() => update((x) => { x.pets = (x.pets ?? []).filter((entry) => entry.id !== pet.id); })} />
      ))}
      <div className="row">
        <button className="btn" onClick={() => update((x) => { x.pets = [...(x.pets ?? []), newPet()]; })}>
          <GameIcon className="btn-icon" name="paw" /> Добавить питомца
        </button>
      </div>
    </div>
  );
}
