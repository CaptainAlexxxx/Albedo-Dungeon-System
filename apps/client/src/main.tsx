import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { initNet } from "./net";
import "./styles.css";

// autoUpdate: новая версия ставится и страница перезагружается сама.
// Раз в минуту спрашиваем, не вышла ли новая сборка, чтобы не ждать следующего открытия.
let swReg: ServiceWorkerRegistration | undefined;
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    swReg = reg;
    if (reg) setInterval(() => reg.update(), 60_000);
  },
});

// живая перезагрузка: сервер мастера сообщает версию сборки, при смене — обновляемся сразу
if (import.meta.env.PROD && "EventSource" in window) {
  let version: string | undefined;
  new EventSource(`${import.meta.env.BASE_URL}api/live`).onmessage = (e) => {
    if (version === undefined) version = e.data;
    else if (e.data !== version) {
      version = e.data;
      swReg?.update();
      setTimeout(() => location.reload(), 1500);
    }
  };
}
initNet();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
