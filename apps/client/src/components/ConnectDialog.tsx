import { useState } from "react";
import { useStore } from "../store";
import { pendingIds, useNet } from "../net";
import { Field } from "./common";

const STATUS_TEXT = { off: "Не подключено", connecting: "Подключаюсь…", online: "Подключено", error: "Нет связи" } as const;

export function StatusDot() {
  const status = useNet((s) => s.status);
  return <span className={`dot dot-${status}`} />;
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const net = useNet();
  const characters = useStore((s) => s.characters);
  const activeId = useStore((s) => s.activeId);
  const [asGm, setAsGm] = useState(net.asGm);
  useStore((s) => s.characters); // перерисовка счётчика неотправленных
  const pending = pendingIds().length;
  const busy = net.status === "connecting" || net.status === "online";

  const connect = () => {
    const patch: Parameters<typeof net.configure>[0] = { asGm };
    if (!asGm && net.linked.length === 0 && activeId) patch.linked = [activeId];
    net.configure(patch);
    net.connect();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Подключение к мастеру</h3>
          <button className="btn btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="status-line">
          <StatusDot /> {STATUS_TEXT[net.status]}
          {net.status === "online" && net.campaignName && <b> · {net.campaignName}</b>}
          {net.role === "gm" && <span className="chip active">мастер</span>}
        </div>
        {net.error && <div className="alert alert-error">{net.error}</div>}
        {net.info && <div className="alert alert-ok">{net.info}</div>}

        <div className="segmented">
          <button className={!asGm ? "active" : ""} disabled={busy} onClick={() => setAsGm(false)}>
            Я игрок
          </button>
          <button className={asGm ? "active" : ""} disabled={busy} onClick={() => setAsGm(true)}>
            Я мастер
          </button>
        </div>

        <Field label="Адрес сервера мастера">
          <input
            className="text-input"
            disabled={busy}
            placeholder={`${location.origin} (по умолчанию)`}
            value={net.url}
            onChange={(e) => net.configure({ url: e.target.value })}
          />
        </Field>
        <p className="muted small">
          Мастер присылает ссылку вида <code>https://xxxx.ngrok-free.app</code>. Оставь пустым, если приложение открыто прямо с сервера
          мастера.
        </p>

        {asGm ? (
          <Field label="Ключ мастера (выводится в консоли сервера)">
            <input
              className="text-input"
              type="password"
              disabled={busy}
              value={net.gmKey}
              onChange={(e) => net.configure({ gmKey: e.target.value })}
            />
          </Field>
        ) : (
          <>
            <div className="edit-grid">
              <Field label="Код кампании">
                <input
                  className="text-input code-input"
                  disabled={busy}
                  value={net.code}
                  onChange={(e) => net.configure({ code: e.target.value.toUpperCase() })}
                />
              </Field>
              <Field label="Твоё имя (для мастера)">
                <input className="text-input" disabled={busy} value={net.playerName} onChange={(e) => net.configure({ playerName: e.target.value })} />
              </Field>
            </div>
            <div className="field">
              <span className="field-label">Какие анкеты видит мастер</span>
              {Object.values(characters).map((c) => (
                <label key={c.id} className="check-row">
                  <input type="checkbox" checked={net.linked.includes(c.id)} onChange={() => net.toggleLinked(c.id)} />
                  {c.name}
                </label>
              ))}
              <span className="muted small">
                {pending > 0
                  ? `Не отправлено изменений: ${pending}. Уйдут мастеру автоматически, как только будет связь.`
                  : "Все изменения у мастера."}
              </span>
            </div>
          </>
        )}

        <div className="modal-actions">
          {busy || net.autoConnect ? (
            <button className="btn btn-danger" onClick={net.disconnect}>
              Отключиться
            </button>
          ) : (
            <button className="btn btn-primary" onClick={connect}>
              Подключиться
            </button>
          )}
          {net.status === "error" && !busy && (
            <button className="btn" onClick={connect}>
              Повторить
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
