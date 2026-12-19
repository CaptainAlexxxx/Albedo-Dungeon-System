import { it, expect, vi } from "vitest";
import {
  createCharacter,
  defaultRuleset,
  computeSheet,
  applyRest,
  type ServerMessage,
  type ClientMessage,
  DEFAULT_BANDIT,
  draftEnemyDeck,
  merchantOffer,
  playerItemView,
} from "@dnd/engine";
import { generate, stockShopGear, fundBattle, freshRegion, partyScale, haggle, price } from "./expedition.ts";
import { WebSocket } from "ws";

vi.mock("./config.ts", async () => {
  const fs = await import("node:fs"),
    os = await import("node:os"),
    path = await import("node:path");
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "dnd-expedition-"));
  return {
    DATA_DIR,
    configPath: "test",
    saveConfig: () => {},
    loadConfig: () => ({ port: 0, gmKey: "test", campaignCode: "PLAY", campaignName: "Тест", discordWebhookUrl: "" }),
  };
});

/** Отряд, в котором первый враг раздаёт Кураж союзникам. */
const WAR_CRY_SEED = Array.from({ length: 1000 }, (_, seed) => seed).find((seed) => draftEnemyDeck(3, seed).cards[0].id === "war-cry")!;

it("ограничивает награды, цены и результаты торга", () => {
  const c = createCharacter(defaultRuleset);
  expect(partyScale([c, c]).budget).toBe(2 * partyScale([c]).budget);
  expect(price({ type: "twoHandedWeapon", ammoKind: "arrow", price: 50 }, 1)).toBe(50);
  expect(price({ ammoKind: "arrow", price: 1 }, 1)).toBe(2);
  expect(price({ price: 10000 }, 20)).toBe(10000);
  expect(price({ price: 30 }, 10)).toBeGreaterThan(price({ price: 30 }, 1));
  expect(haggle(100, false, 7, 20).price).toBe(80);
  expect(haggle(100, true, -3, 1).price).toBe(80);
  c.xp = computeSheet(c, defaultRuleset).maxXp;
  expect(applyRest(c, defaultRuleset).level).toBe(2);
  expect(c.level).toBe(1);
});

it("две сессии, карты, права, рисование, добыча, продажа и покупка", async () => {
  const { http } = await import("./index.ts");
  const address = http.address();
  if (!address || typeof address === "string") throw Error("Нет тестового сервера");
  const connect = async () => {
    const socket = new WebSocket("ws://127.0.0.1:" + address.port + "/ws");
    const events: ServerMessage[] = [];
    socket.on("message", (raw) => events.push(JSON.parse(String(raw))));
    await new Promise<void>((resolve) => socket.once("open", resolve));
    return {
      socket,
      events,
      async ask<T extends ServerMessage["type"]>(msg: ClientMessage, type: T) {
        events.length = 0;
        socket.send(JSON.stringify(msg));
        await vi.waitFor(
          () =>
            expect(
              events.some((e) => e.type === type),
              JSON.stringify([msg.type, events.map((e) => (e.type === "inventory:error" ? e.message : e.type))]),
            ).toBe(true),
          { interval: 10, timeout: 3000 },
        );
        return events.find((e) => e.type === type) as Extract<ServerMessage, { type: T }>;
      },
    };
  };
  const gm = await connect(),
    user = await connect();
  try {
    await gm.ask({ type: "gm:auth", gmKey: "test" }, "table");
    await user.ask({ type: "join", playerId: "p", playerName: "Лира", code: "PLAY" }, "table");
    const c = createCharacter(defaultRuleset);
    c.gold = 500;
    c.classInfo.name = "Воин";
    c.xp = 10;
    await user.ask({ type: "character:update", character: c }, "inventory");
    const op = { type: "expedition", scene: "Начало" } as const;
    const base = { name: "Эльф", x: 0, y: 0, size: 4, color: "#333333" };
    await gm.ask({ type: "gm:token", token: { ...base, id: "hero", characterId: c.id, ownerPlayerId: "p" } }, "table");
    const stroke = { id: "a", points: [{ x: 1, y: 2 }], color: "#ffffff", width: 4 };
    await user.ask({ ...op, action: "draw", global: true, stroke }, "inventory:error");
    for (const right of ["draw", "shop"] as const)
      await gm.ask({ ...op, action: "grant", player: "p", right, enabled: true }, "table");
    const learned = await user.ask(
      { ...op, action: "learn", characterId: c.id, classId: "Fighter", nodeId: "second-wind" },
      "character:sync",
    );
    expect(learned.characters[0].classInfo.fighter?.learned).toContain("second-wind");
    const rested = await user.ask({ type: "inventory:rest", characterId: c.id }, "character:sync");
    expect(rested.characters[0].level).toBe(2);
    const world = (await user.ask({ ...op, action: "draw", global: true, stroke }, "table")).state.adventure!.world;
    expect(world.strokes).toHaveLength(1);
    await user.ask({ ...op, action: "erase", global: true, id: world.strokes![0].id }, "table");
    const place = await gm.ask({ ...op, action: "spawn", destination: "Брод", point: { x: 100, y: 200 } }, "table");
    await gm.ask({ ...op, action: "travel", id: place.state.adventure!.world.tokens[0].id }, "table");
    const found = await user.ask({ ...op, action: "open", id: "point", characterId: c.id }, "container");
    expect(found.view.items[0].category).toBe("ingredient");
    const board = (await gm.ask({ ...op, action: "spawn", point: { x: 800, y: 0 } }, "table")).state;
    const id = board.tokens.find((t) => t.find === "chest")!.id;
    const open = { ...op, characterId: c.id, action: "open", id } as const;
    const inspection = (await gm.ask({ ...open, characterId: "" }, "container")).view;
    expect(inspection.characterId).toBe("");
    await user.ask(open, "inventory:error");
    gm.socket.send(JSON.stringify({ type: "token:move", id, x: 30, y: 0 }));
    await gm.ask({ type: "ping" }, "pong");
    const box = (await user.ask(open, "container")).view;
    expect(inspection.items.filter((i) => i.gear)).toHaveLength(1);
    expect(box.items).toEqual(inspection.items.map(playerItemView));
    expect(box.gold).toBeGreaterThan(0);
    expect((await user.ask(open, "container")).view.items).toEqual(box.items);
    await user.ask({ ...open, action: "take", itemId: "gold" }, "container");
    await user.ask({ ...open, action: "take", itemId: "gold" }, "inventory:error");
    await gm.ask({ ...op, action: "switch", name: "Лес" }, "table");
    expect(
      (await gm.ask({ ...op, scene: "Лес", action: "switch", name: "Начало" }, "table")).state.tokens.some(
        (t) => t.id === id,
      ),
    ).toBe(true);
    expect((await user.ask(open, "container")).view.gold).toBe(0);
    for (const shop of ["smith", "herbs", "goods", "magic"] as const) {
      await gm.ask({ ...op, action: "stock", shop }, "table");
      const stock = (await user.ask({ ...open, id: "shop" }, "container")).view;
      expect(stock.items.length).toBeGreaterThan(3);
      expect(stock.items.every((i) => (i.type ? i.qty === 1 : i.qty <= 10))).toBe(true);
      expect(stock.items.some((i) => i.gear)).toBe(true);
      expect(stock.items.every((i) => !i.gear || i.gear.identified || i.gear.hidden)).toBe(true);
      if (shop === "smith") expect(stock.items.some((i) => i.weaponKind)).toBe(true);
      if (shop === "magic")
        expect(stock.items.filter((i) => i.name.includes("Свиток")).length).toBeGreaterThan(stock.items.length / 2);
    }
    const stock = (await user.ask({ ...open, id: "shop" }, "container")).view;
    const preview = (await gm.ask({ ...open, id: "shop", characterId: "" }, "container")).view;
    expect(preview.items.map(playerItemView)).toEqual(stock.items);
    await user.ask(open, "container");
    const bought = await user.ask(
      { ...open, id: "shop", merchant: "magic", action: "take", itemId: stock.items[0].id, bargain: true },
      "container",
    );
    expect(bought.view.roll?.price).toBeGreaterThan(0);
    const itemId = Object.keys(bought.view.rates)[0];
    expect(itemId).toBeTruthy();
    await user.ask({ ...open, action: "sell", id: "shop", itemId, bargain: true }, "container");
    await gm.ask({ ...op, action: "grant", player: "p", right: "shop", enabled: false }, "table");
    await user.ask(
      { ...open, id: "shop", merchant: "magic", action: "take", itemId: stock.items[0].id },
      "inventory:error",
    );
    const edit = {
      type: "inventory:replay",
      edit: {
        id: "e1",
        characterId: c.id,
        action: { kind: "saveNote", item: { name: "Записка", id: "note1", description: "", qty: 2 } },
      },
    } as const;
    await user.ask(edit, "inventory:replayed");
    const spend = {
      ...edit,
      edit: { ...edit.edit, id: "e2", action: { kind: "spent", itemId: "note1", qty: 1, charges: 0 } },
    } as const;
    await user.ask(spend, "inventory:replayed");
    await user.ask(spend, "inventory:replayed");
    const bag = user.events.find((e) => e.type === "inventory");
    expect(bag?.inventory.bags[c.id].find((i) => i.id === "note1")?.qty).toBe(1);
    const enemy = (
      await gm.ask(
        { type: "gm:token", libraryEnemyId: DEFAULT_BANDIT.id, token: { ...base, id: "foe", name: "Бандит" } },
        "table",
      )
    ).state.tokens.find((t) => t.id === "foe")!;
    const hp = enemy.resources!.find((r) => r.type === "HP")!;
    expect(
      user.events
        .filter((e) => e.type === "table")
        .at(-1)
        ?.state.tokens.find((t) => t.id === "foe")?.resources,
    ).toBeUndefined();
    await gm.ask(
      { type: "token:vital", tokenId: "foe", resource: "HP", previous: hp.value, previousMax: hp.max, value: 0 },
      "table",
    );
    expect((await user.ask({ ...open, id: "foe" }, "container")).view.gold).toBeGreaterThan(0);
    const placed = await gm.ask({ ...op, action: "spawn", ingredient: "5e14:paper", point: { x: 1, y: 1 } }, "table");
    const paper = placed.state.tokens.find((t) => t.ingredient === "5e14:paper")!;
    const mat = (await user.ask({ ...open, id: paper.id }, "container")).view.items[0];
    expect(mat.category).toBe("material");
    await user.ask({ ...open, id: paper.id, action: "take", itemId: mat.id }, "container");
    await gm.ask(
      {
        type: "library:save",
        kind: "enemies",
        entry: { ...DEFAULT_BANDIT, id: "pack", formation: { count: 3, difficulty: 105, seed: WAR_CRY_SEED, focus: "" } },
      },
      "library",
    );
    const group = await gm.ask({ type: "gm:token", token: { ...base, id: "one" }, libraryEnemyId: "pack" }, "table");
    const members = group.state.tokens.filter((t) => t.libraryEnemy?.id === "pack");
    expect(members).toHaveLength(3);
    expect(members.every((t) => t.enemy?.profile.abilities.length === 2 && t.libraryEnemy?.weakness && t.libraryEnemy.tactic)).toBe(true);
    // один тип врага: механика общая, характер у каждого свой
    for (const member of members) expect(member.enemy!.profile).toEqual(members[0].enemy!.profile);
    expect(new Set(members.map((t) => t.libraryEnemy?.quirk)).size).toBe(3);
    for (const { name, libraryEnemy } of members) expect(name).toBe("Бандит · " + libraryEnemy!.quirk!.split(" — ")[0]);
    expect(new Set(members.map((t) => t.x + "," + t.y)).size).toBe(3);
    const repeat = await gm.ask({ type: "gm:token", token: { ...base, id: "two" }, libraryEnemyId: "pack" }, "table");
    const second = repeat.state.tokens.filter((t) => t.libraryEnemy?.id === "pack" && !members.some((m) => m.id === t.id));
    expect(second).toHaveLength(3);
    expect(second[0].libraryEnemy?.theme).not.toBe(members[0].libraryEnemy?.theme);
    for (const t of second) await gm.ask({ type: "gm:tokenDelete", id: t.id }, "table");
    const buffed = await gm.ask(
      {
        type: "spell:cast",
        npcTokenId: members[0].id,
        characterId: "npc-" + members[0].id,
        abilityId: members[0].enemy!.profile.abilities[0].id,
        targetId: members[1].id,
      },
      "table",
    );
    const recipient = buffed.state.tokens.find((t) => t.id === members[1].id)!;
    expect(recipient.enemy?.state?.conditions).toContain("raging");
    const started = (await gm.ask({ type: "gm:combatStart" }, "table")).state;
    await gm.ask(
      {
        type: "token:vital",
        tokenId: recipient.id,
        resource: "HP",
        previous: recipient.enemy!.hp,
        previousMax: recipient.enemy!.profile.maxHp,
        value: 0,
      },
      "table",
    );
    const ended = await gm.ask({ type: "gm:combatEnd", id: started.combat!.id }, "table");
    expect(ended.state.adventure!.fights).toBe(1);
    const retry = await gm.ask({ type: "gm:combatStart" }, "table");
    expect((await gm.ask({ type: "gm:combatEnd", id: retry.state.combat!.id }, "table")).state.adventure!.fights).toBe(
      1,
    );
  } finally {
    user.socket.close();
    gm.socket.close();
    http.close();
  }
}, 60000);

it("лимиты на 15, 20 и 30 боёв для каждого героя", () => {
  const c = createCharacter(defaultRuleset);
  for (const count of [1, 3, 6])
    for (const rounds of [15, 20, 30]) {
      const region = freshRegion(),
        party = Array(count).fill(c);
      for (let n = 0; n < rounds; n++) fundBattle(region, party, n);
      expect(region.extraGear).toBe((rounds * count) / 5);
      expect(region.bounty! / (rounds * count)).toBeCloseTo(23, -1);
    }
});

it("смена сцен не печатает золото и не сбрасывает лимит наград", () => {
  const party = [createCharacter(defaultRuleset)];
  const ledger = freshRegion();
  const source = { id: "test", name: "Сундук", x: 0, y: 0, size: 1, color: "#fff", find: "chest" as const };
  let total = 0;
  for (let battle = 0; battle <= 30; battle++) {
    if (battle > 0) fundBattle(ledger, party, battle - 1);
    const expected = partyScale(party).budget + (ledger.bounty ?? 0);
    for (let n = 0; n < 20; n++) total += generate(freshRegion(), party, [], [], source, undefined, ledger).gold;
    expect(total).toBe(expected);
    expect(ledger.spent).toBe(total);
  }
});

it("сундуки и лавки получают процедурную экипировку в пределах бюджета", () => {
  const c = createCharacter(defaultRuleset);
  const chest = { id: "test", name: "Сундук", x: 0, y: 0, size: 1, color: "#fff", find: "chest" as const };
  for (const level of [1, 10, 20]) {
    const party = [{ ...c, level }];
    const ledger = freshRegion();
    let worth = 0;
    let found = 0;
    for (let n = 0; n < 60; n++) {
      const box = generate(freshRegion(), party, [], [], chest, undefined, ledger, {});
      const gear = box.items.filter((i) => i.gear);
      expect(gear.length).toBeLessThanOrEqual(1);
      for (const item of gear) {
        expect(item.gear!.rarity).not.toBe("legendary");
        expect(item.gear!.itemLevel).toBe(level);
      }
      found += gear.length;
      worth += box.gold + gear.reduce((sum, i) => sum + merchantOffer(i), 0);
    }
    expect(found).toBeGreaterThan(0);
    expect(worth).toBe(ledger.spent);
    expect(worth).toBeLessThanOrEqual(partyScale(party).budget);
  }
  for (const shop of ["smith", "herbs", "goods", "magic"] as const) {
    const box = generate(freshRegion(), [c], [], [], shop, undefined, undefined, {});
    const count = box.items.length;
    expect(count).toBeGreaterThan(0);
    expect(box.items.every((i) => i.gear && i.gear.rarity !== "legendary" && i.gear.rarity !== "common" && i.price! >= 18)).toBe(true);
    expect(stockShopGear(box, [c], {})).toBe(false);
    expect(box.items).toHaveLength(count);
  }
});

it("чем выше редкость, тем дороже вещь", () => {
  const c = { ...createCharacter(defaultRuleset), level: 20 };
  const items = Array.from({ length: 80 }, () => generate(freshRegion(), [c], [], [], "magic", undefined, undefined, {}))
    .flatMap((box) => box.items);
  const average = (rarity: string) => {
    const prices = items.filter((i) => i.gear?.rarity === rarity).map((i) => i.price!);
    return prices.reduce((sum, value) => sum + value, 0) / prices.length;
  };
  expect(average("rare")).toBeGreaterThan(average("uncommon"));
  expect(average("epic")).toBeGreaterThan(average("rare"));
});
