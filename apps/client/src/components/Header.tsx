import { useRef, useState } from "react";
import { formatMod, withModifier } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { NumInput, TextInput } from "./common";

function Bar(props: { kind: "hp" | "mp" | "xp"; cur: number; max: number; onClick?: () => void; small?: boolean }) {
  const pct = props.max > 0 ? Math.max(0, Math.min(100, (props.cur / props.max) * 100)) : 0;
  const label = props.kind === "xp" ? "XP" : props.kind.toUpperCase();
  return (
    <button className={`bar bar-${props.kind} ${props.small ? "bar-small" : ""}`} onClick={props.onClick} disabled={!props.onClick}>
      <span className="bar-fill" style={{ width: `${pct}%` }} />
      <span className="bar-text">
        {props.cur}/{props.max} {label}
      </span>
    </button>
  );
}

/** Окно урона/лечения для HP или MP. */
function ResourcePopover(props: { kind: "hp" | "mp"; onClose: () => void }) {
  const { c, sheet } = useActive();
  const update = useUpdate();
  const [amount, setAmount] = useState(1);
  const max = props.kind === "hp" ? sheet.maxHp : sheet.maxMp;
  const apply = (sign: 1 | -1) => {
    update((ch) => {
      if (props.kind === "hp" && sign < 0) {
        // урон сначала снимает временные HP
        let dmg = amount;
        const fromTemp = Math.min(ch.tempHp, dmg);
        ch.tempHp -= fromTemp;
        dmg -= fromTemp;
        ch.hp = Math.max(0, ch.hp - dmg);
      } else {
        ch[props.kind] = Math.max(0, Math.min(max, ch[props.kind] + sign * amount));
      }
    });
    props.onClose();
  };
  return (
    <div className="popover" onClick={(e) => e.stopPropagation()}>
      <div className="popover-title">
        {props.kind === "hp" ? "Здоровье" : "Мана"}: {c[props.kind]}/{max}
        {props.kind === "hp" && c.tempHp > 0 ? ` (+${c.tempHp} врем.)` : ""}
      </div>
      <NumInput value={amount} min={0} onChange={setAmount} />
      <div className="popover-row">
        <button className="btn btn-danger" onClick={() => apply(-1)}>
          {props.kind === "hp" ? "Урон" : "Потратить"}
        </button>
        <button className="btn btn-ok" onClick={() => apply(1)}>
          {props.kind === "hp" ? "Лечение" : "Восстановить"}
        </button>
      </div>
      {props.kind === "hp" && (
        <div className="popover-row">
          <span className="muted">Временные HP</span>
          <NumInput value={c.tempHp} min={0} onChange={(v) => update((ch) => void (ch.tempHp = v))} />
        </div>
      )}
      <button className="btn btn-ghost" onClick={props.onClose}>
        Закрыть
      </button>
    </div>
  );
}

async function fileToAvatar(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const s = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  return canvas.toDataURL("image/webp", 0.85);
}

export function Header() {
  const { c, sheet, rs, edit, readOnly } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const rest = useStore((s) => s.rest);
  const [pop, setPop] = useState<"hp" | "mp" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <header className="sheet-header" onClick={() => setPop(null)}>
      <div className="identity">
        <div className="avatar-wrap">
          <button
            className="avatar"
            style={{ backgroundImage: `url(${c.avatar ?? import.meta.env.BASE_URL + "avatar-placeholder.png"})` }}
            onClick={() => edit && fileRef.current?.click()}
            title={edit ? "Сменить портрет" : c.name}
          />
          {edit ? (
            <NumInput className="level-badge level-input" value={c.level} min={1} onChange={(v) => update((ch) => void (ch.level = v))} />
          ) : (
            <span className="level-badge" title="Уровень">
              {c.level}
            </span>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const url = await fileToAvatar(f);
                update((ch) => void (ch.avatar = url));
              }
              e.target.value = "";
            }}
          />
        </div>
        <div className="identity-main">
          {edit ? (
            <TextInput className="name-input" value={c.name} onChange={(v) => update((ch) => void (ch.name = v))} />
          ) : (
            <h1 className="char-name">{c.name}</h1>
          )}
          <div className="bars" onClick={(e) => e.stopPropagation()}>
            <div className="bar-anchor">
              <Bar kind="hp" cur={c.hp + c.tempHp} max={sheet.maxHp} onClick={readOnly ? undefined : () => setPop(pop === "hp" ? null : "hp")} />
              {pop === "hp" && <ResourcePopover kind="hp" onClose={() => setPop(null)} />}
            </div>
            <div className="bar-anchor">
              <Bar kind="mp" cur={c.mp} max={sheet.maxMp} onClick={readOnly ? undefined : () => setPop(pop === "mp" ? null : "mp")} />
              {pop === "mp" && <ResourcePopover kind="mp" onClose={() => setPop(null)} />}
            </div>
            {edit ? (
              <div className="xp-edit">
                XP <NumInput value={c.xp} min={0} onChange={(v) => update((ch) => void (ch.xp = v))} /> / {sheet.maxXp}
              </div>
            ) : (
              <Bar kind="xp" small cur={c.xp} max={sheet.maxXp} />
            )}
          </div>
        </div>
      </div>

      <div className="header-stats">
        <div className="hstat">
          <div className="hstat-value">
            {sheet.speed} {rs.distanceUnit}
          </div>
          <div className="hstat-label">Скорость</div>
        </div>
        <button className="hstat hstat-btn" onClick={() => doRoll("Инициатива", withModifier(rs.checkDie, sheet.initiative), { check: true })}>
          <div className="hstat-value">{formatMod(sheet.initiative)}</div>
          <div className="hstat-label">Инициатива</div>
        </button>
        <div className="hstat">
          <div className="hstat-value">{sheet.armorClass}</div>
          <div className="hstat-label">КД</div>
        </div>
        <div className="hstat">
          <div className="hstat-value hstat-stepper">
            {!readOnly && (
              <button className="step" onClick={() => update((ch) => void (ch.inspiration = Math.max(0, ch.inspiration - 1)))}>
                −
              </button>
            )}
            {c.inspiration}
            {!readOnly && (
              <button className="step" onClick={() => update((ch) => void ch.inspiration++)}>
                +
              </button>
            )}
          </div>
          <div className="hstat-label">Вдохновение</div>
        </div>
      </div>

      <div className="header-right">
        <div className="hstat">
          <div className="hstat-value">
            {edit ? (
              <NumInput value={c.gold} min={0} onChange={(v) => update((ch) => void (ch.gold = v))} />
            ) : (
              c.gold.toLocaleString("ru-RU")
            )}
          </div>
          <div className="hstat-label">
            <span className="coin" /> Золото
          </div>
        </div>
        {!readOnly && (
        <button
          className="hstat hstat-btn"
          onClick={() => {
            if (confirm("Отдохнуть? HP и MP восстановятся по правилам отдыха.")) rest();
          }}
        >
          <div className="hstat-value">Отдых</div>
          <div className="hstat-label">
            <span className="rest-icon">☾</span>
          </div>
        </button>
        )}
      </div>
    </header>
  );
}
