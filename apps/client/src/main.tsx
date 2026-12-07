import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { initNet } from "./net";
import "./styles.css";

// autoUpdate: новая версия ставится и страница перезагружается сама.
// Раз в минуту спрашиваем, не вышла ли новая сборка, чтобы не ждать следующего открытия.
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (reg) setInterval(() => reg.update(), 60_000);
  },
});
initNet();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
