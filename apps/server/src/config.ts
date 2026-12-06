import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const CONFIG_PATH = join(DATA_DIR, "config.json");

export interface ServerConfig {
  port: number;
  campaignName: string;
  /** код, который игроки вводят для подключения */
  campaignCode: string;
  /** секретный ключ мастера */
  gmKey: string;
  /** URL Discord webhook (Настройки канала → Интеграции → Вебхуки). Пусто — выключено. */
  discordWebhookUrl: string;
}

const code = () => randomBytes(3).toString("hex").toUpperCase();

/** Читает data/config.json, создаёт его со случайными кодами при первом запуске. */
export function loadConfig(): ServerConfig {
  mkdirSync(DATA_DIR, { recursive: true });
  const defaults: ServerConfig = {
    port: 8787,
    campaignName: "Моя кампания",
    campaignCode: code(),
    gmKey: randomBytes(12).toString("base64url"),
    discordWebhookUrl: "",
  };
  let cfg = defaults;
  if (existsSync(CONFIG_PATH)) {
    cfg = { ...defaults, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
  }
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  if (process.env.PORT) cfg = { ...cfg, port: Number(process.env.PORT) };
  return cfg;
}

/** Сохранить изменённые настройки (порт из переменной PORT в файл не пишется). */
export function saveConfig(patch: Partial<ServerConfig>) {
  const onDisk = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as ServerConfig;
  writeFileSync(CONFIG_PATH, JSON.stringify({ ...onDisk, ...patch }, null, 2));
}

export const configPath = CONFIG_PATH;
