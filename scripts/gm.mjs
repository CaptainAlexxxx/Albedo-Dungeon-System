// Мастерский режим с автоперезапуском: пересборка PWA при правках клиента
// и перезапуск сервера при правках сервера или движка.
import { spawn } from "node:child_process";

const tasks = [
  { name: "client", color: 36, args: ["run", "build", "-w", "@dnd/client", "--", "--watch"] },
  { name: "server", color: 33, args: ["exec", "-w", "@dnd/server", "--", "tsx", "watch", "--clear-screen=false", "--include", "../../packages/engine/src/**/*.ts", "src/index.ts"] },
];

const children = tasks.map(({ name, color, args }) => {
  const child = spawn("npm", args, { shell: true, stdio: ["inherit", "pipe", "pipe"] });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let rest = "";
    stream.on("data", (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(prefix + line + "\n");
    });
  }
  child.on("exit", (code) => {
    process.stdout.write(`${prefix}завершился с кодом ${code}\n`);
    stop(code ?? 1);
  });
  return child;
});

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
