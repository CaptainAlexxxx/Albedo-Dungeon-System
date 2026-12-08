import type { RollLogEntry } from "@dnd/engine";

/**
 * Отправка в Discord через webhook. URL хранится только на сервере мастера,
 * игроки его не видят. Discord ограничивает ~30 сообщений в минуту на вебхук,
 * поэтому шлём через простую очередь.
 */
export class DiscordWebhook {
  private queue: object[] = [];
  private busy = false;

  constructor(private url: string) {}

  setUrl(url: string) {
    this.url = url.trim();
  }

  get enabled() {
    return /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\//.test(this.url);
  }

  sendRoll(e: RollLogEntry) {
    if (e.note) {
      this.send({ username: e.who.slice(0, 80) || "Эффект", content: e.label });
      return;
    }
    const crit = e.natural === 20 ? " — **КРИТ!**" : e.natural === 1 ? " — *провал*" : "";
    this.send({
      username: e.who.slice(0, 80) || "Бросок",
      embeds: [
        {
          title: `${e.label}: ${e.total}${crit}`,
          description: `\`${e.notation}\` → ${e.breakdown}`,
          color: e.natural === 20 ? 0xf2c94c : e.natural === 1 ? 0xd23c3c : 0x6fa8dc,
          timestamp: new Date(e.at).toISOString(),
        },
      ],
    });
  }

  sendText(content: string) {
    this.send({ content });
  }

  private send(payload: object) {
    if (!this.enabled) return;
    this.queue.push(payload);
    void this.pump();
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const payload = this.queue.shift()!;
      try {
        const res = await fetch(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.status === 429) {
          const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
          this.queue.unshift(payload);
          await sleep((body.retry_after ?? 1) * 1000);
          continue;
        }
        if (!res.ok) console.warn(`[discord] ${res.status} ${await res.text()}`);
      } catch (err) {
        console.warn("[discord] не удалось отправить:", (err as Error).message);
      }
      await sleep(250);
    }
    this.busy = false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
