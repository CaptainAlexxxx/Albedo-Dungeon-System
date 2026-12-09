import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import type { Character, StoredCharacter } from "@dnd/engine";
import { DATA_DIR } from "./config.ts";

/** Хранилище кампании: файл data/campaign.db (встроенный в Node SQLite, ничего ставить не надо). */
export class CampaignDb {
  private db: DatabaseSync;

  constructor(file = join(DATA_DIR, "campaign.db")) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS characters (
        id          TEXT PRIMARY KEY,
        player_id   TEXT NOT NULL,
        player_name TEXT NOT NULL,
        data        TEXT NOT NULL,
        updated_at  INTEGER NOT NULL,
        received_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kv (
        key  TEXT PRIMARY KEY,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS rolls (
        id   TEXT PRIMARY KEY,
        at   INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS summon_commands (
        id TEXT PRIMARY KEY
      );
    `);
  }

  transaction<T>(run: () => T): T {
    this.db.exec("BEGIN");
    try {
      const result = run();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  hasSummonCommand(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM summon_commands WHERE id = ?").get(id);
  }

  addSummonCommand(id: string) {
    this.db.prepare("INSERT INTO summon_commands (id) VALUES (?)").run(id);
  }

  /**
   * Сохраняет анкету, если она новее уже сохранённой.
   * Анкету может обновлять только тот игрок, который прислал её первым.
   */
  upsertCharacter(playerId: string, playerName: string, c: Character): StoredCharacter | null {
    const existing = this.db.prepare("SELECT player_id, updated_at FROM characters WHERE id = ?").get(c.id) as
      | { player_id: string; updated_at: number }
      | undefined;
    if (existing && existing.player_id !== playerId) return null;
    if (existing && existing.updated_at >= c.updatedAt) return null;
    const receivedAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO characters (id, player_id, player_name, data, updated_at, received_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET player_name = excluded.player_name, data = excluded.data,
           updated_at = excluded.updated_at, received_at = excluded.received_at`,
      )
      .run(c.id, playerId, playerName, JSON.stringify(c), c.updatedAt, receivedAt);
    return { playerId, playerName, character: c, receivedAt };
  }

  listCharacters(playerId?: string): StoredCharacter[] {
    const fields = "SELECT player_id, player_name, data, received_at FROM characters";
    const rows = (playerId === undefined
      ? this.db.prepare(`${fields} ORDER BY player_name`).all()
      : this.db.prepare(`${fields} WHERE player_id = ?`).all(playerId)) as {
      player_id: string;
      player_name: string;
      data: string;
      received_at: number;
    }[];
    return rows.map((r) => ({
      playerId: r.player_id,
      playerName: r.player_name,
      character: JSON.parse(r.data) as Character,
      receivedAt: r.received_at,
    }));
  }

  getCharacter(id: string): StoredCharacter | undefined {
    const r = this.db.prepare("SELECT player_id, player_name, data, received_at FROM characters WHERE id = ?").get(id) as
      | { player_id: string; player_name: string; data: string; received_at: number }
      | undefined;
    if (r) return { playerId: r.player_id, playerName: r.player_name, character: JSON.parse(r.data) as Character, receivedAt: r.received_at };
  }

  updateCharacter(c: Character) {
    this.db.prepare("UPDATE characters SET data = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(c), c.updatedAt, c.id);
  }

  getKv<T>(key: string): T | undefined {
    const row = this.db.prepare("SELECT data FROM kv WHERE key = ?").get(key) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }

  setKv(key: string, value: unknown) {
    this.db
      .prepare("INSERT INTO kv (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data")
      .run(key, JSON.stringify(value));
  }

  deleteCharacter(id: string) {
    this.db.prepare("DELETE FROM characters WHERE id = ?").run(id);
  }

  addRoll(id: string, at: number, data: unknown) {
    return this.db.prepare("INSERT OR IGNORE INTO rolls (id, at, data) VALUES (?, ?, ?)").run(id, at, JSON.stringify(data)).changes > 0;
  }

  recentRolls<T>(limit = 50): T[] {
    const rows = this.db.prepare("SELECT data FROM rolls ORDER BY at DESC LIMIT ?").all(limit) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as T);
  }
}
