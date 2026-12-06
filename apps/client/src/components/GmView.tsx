import { useEffect, useState } from "react";
import { computeSheet } from "@dnd/engine";
import { SheetContext, useStore } from "../store";
import { useNet } from "../net";
import { Sheet } from "./Sheet";
import { Field } from "./common";

function ago(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "только что";
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  return new Date(ts).toLocaleDateString("ru-RU");
}

function CampaignSettings() {
  const settings = useNet((s) => s.settings);
  const send = useNet((s) => s.send);
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  if (!settings || !draft) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);

  return (
    <details className="card gm-settings">
      <summary>
        <b>Настройки кампании</b> <span className="muted">· код для игроков:</span> <code className="code-big">{settings.campaignCode}</code>
      </summary>
      <div className="edit-grid">
        <Field label="Название кампании">
          <input className="text-input" value={draft.campaignName} onChange={(e) => setDraft({ ...draft, campaignName: e.target.value })} />
        </Field>
        <Field label="Код для игроков">
          <input
            className="text-input code-input"
            value={draft.campaignCode}
            onChange={(e) => setDraft({ ...draft, campaignCode: e.target.value.toUpperCase() })}
          />
        </Field>
      </div>
      <Field label="Discord webhook (Канал → Настройки → Интеграции → Вебхуки → Копировать URL)">
        <input
          className="text-input"
          type="password"
          placeholder="https://discord.com/api/webhooks/…"
          value={draft.discordWebhookUrl}
          onChange={(e) => setDraft({ ...draft, discordWebhookUrl: e.target.value })}
        />
      </Field>
      <div className="row">
        <button className="btn btn-primary" disabled={!dirty} onClick={() => send({ type: "gm:settings", settings: draft })}>
          Сохранить
        </button>
        <button className="btn" disabled={dirty || !settings.discordWebhookUrl} onClick={() => send({ type: "gm:discordTest" })}>
          Проверить Discord
        </button>
      </div>
    </details>
  );
}

export function GmView() {
  const chars = useNet((s) => s.gmCharacters);
  const online = useNet((s) => s.online);
  const info = useNet((s) => s.info);
  const error = useNet((s) => s.error);
  const send = useNet((s) => s.send);
  const rs = useStore((s) => s.ruleset);
  const list = Object.values(chars).sort((a, b) => a.playerName.localeCompare(b.playerName) || a.character.name.localeCompare(b.character.name));
  const [selected, setSelected] = useState<string | null>(null);
  const current = selected ? chars[selected] : list[0];
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="gm">
      <div className="gm-top">
        <CampaignSettings />
        {(info || error) && <div className={"alert " + (error ? "alert-error" : "alert-ok")}>{error || info}</div>}
      </div>

      {list.length === 0 ? (
        <div className="empty">
          Пока ни одной анкеты. Дай игрокам адрес сервера и код кампании — их анкеты появятся здесь, как только они подключатся.
        </div>
      ) : (
        <div className="gm-roster">
          {list.map((sc) => {
            const c = sc.character;
            const sh = computeSheet(c, rs);
            const isOnline = online.includes(sc.playerId);
            const active = current?.character.id === c.id;
            return (
              <button key={c.id} className={"roster-card" + (active ? " active" : "")} onClick={() => setSelected(c.id)}>
                <span
                  className="roster-avatar"
                  style={{ backgroundImage: `url(${c.avatar ?? import.meta.env.BASE_URL + "avatar-placeholder.png"})` }}
                />
                <span className="roster-info">
                  <span className="roster-name">
                    <span className={`dot ${isOnline ? "dot-online" : "dot-off"}`} title={isOnline ? "онлайн" : "офлайн"} /> {c.name}
                  </span>
                  <span className="muted small">
                    {sc.playerName} · ур. {c.level} · {ago(sc.receivedAt)}
                  </span>
                  <span className="mini-bar">
                    <span style={{ width: `${sh.maxHp ? Math.min(100, (c.hp / sh.maxHp) * 100) : 0}%` }} />
                  </span>
                  <span className="small">
                    HP {c.hp}/{sh.maxHp} · MP {c.mp}/{sh.maxMp} · КД {sh.armorClass}
                    {c.conditions.length > 0 && ` · ${c.conditions.length} сост.`}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {current && (
        <div className="gm-sheet">
          <div className="gm-sheet-bar">
            <span className="muted">
              Анкета игрока <b>{current.playerName}</b> · только просмотр · получена {ago(current.receivedAt)}
            </span>
            <button
              className="btn btn-ghost"
              onClick={() => {
                if (confirm(`Убрать анкету «${current.character.name}» из кампании? У игрока она останется.`)) {
                  send({ type: "gm:deleteCharacter", id: current.character.id });
                  setSelected(null);
                }
              }}
            >
              Убрать из кампании
            </button>
          </div>
          <SheetContext.Provider value={{ c: current.character }}>
            <Sheet />
          </SheetContext.Provider>
        </div>
      )}
    </div>
  );
}
