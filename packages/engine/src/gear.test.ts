import { describe, expect, it } from "vitest";
import {
  gearLines, heavyStrength, mainGearAttribute, itemRequirements, realignRequirements, activeCurseItems, affixKeys, AFFIX_LIMIT, applyGearTool, changeInventory, computeSheet, createCharacter, curseText, defaultRuleset,
  GEAR_ADJECTIVES, GEAR_CURSES, gearDamageParts, gearDescription, gearItemName, gearToolLibraryId, magicItemActions, nextPity, playerItemView,
  rarityChances, rollGear, creationBase, CREATION_SLOTS, isTwoHanded, WEAPON_KINDS, toolBlocker, rollRarity, upgradeCost, upgradeGearItem, type GearRoll, type PlacedItem, type Rarity,
} from "./index.ts";

/** Повторяемая последовательность для тестов. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const rs = defaultRuleset;
const sources = {
  races: [{ id: "elf", name: "Эльф" }],
  statuses: [{ id: "st-1", name: "Бодрость", description: "", mods: [{ id: "m1", key: "speed", value: 2 }], conditions: [], duration: 0, updatedAt: 0 }],
  skills: [],
};

const gearItem = (id: string, gear: Partial<GearRoll>, extra: Partial<PlacedItem> = {}): PlacedItem => ({
  id, name: "Вещь", qty: 1, description: "", type: "ring", position: { x: 0, y: 0 },
  gear: { rarity: "rare", itemLevel: 1, identified: true, baseName: "Кольцо", gender: "n", affixes: [], upgrade: 0, ...gear }, ...extra,
});

describe("процедурная экипировка", () => {
  it.each([
    ["epic", "Что в ней скрыто, станет ясно, когда её распознают или наденут."],
    ["legendary", "Её истинная природа откроется не сразу."],
  ] as const)("скрывает подсказку после распознавания предмета %s", (rarity, hint) => {
    const item = gearItem("test", { rarity, identified: false });
    expect(gearDescription(item)).toContain(hint);
    item.gear!.identified = true;
    expect(gearDescription(item)).not.toContain(hint);
    expect(gearDescription({ ...item, description: "Описание мастера" })).toBe("Описание мастера");
  });
  it("на 1 уровне почти всё обычное, легендарное только с 5-го", () => {
    const low = rarityChances({ level: 1, owned: { epic: 0, legendary: 0 }, pity: { epic: 0, legendary: 0 } });
    expect(low.common).toBeGreaterThan(80);
    expect(low.legendary).toBe(0);
    expect(low.epic).toBeGreaterThan(0);
    const five = rarityChances({ level: 5, owned: { epic: 0, legendary: 0 }, pity: { epic: 0, legendary: 0 } });
    expect(five.legendary).toBeGreaterThan(0);
  });

  it("владение снижает шанс, промахи поднимают", () => {
    const base = { level: 10, owned: { epic: 0, legendary: 0 }, pity: { epic: 0, legendary: 0 } };
    const owned = rarityChances({ ...base, owned: { epic: 3, legendary: 0 } });
    const unlucky = rarityChances({ ...base, pity: { epic: 10, legendary: 0 } });
    expect(owned.epic).toBeLessThan(rarityChances(base).epic);
    expect(unlucky.epic).toBeGreaterThan(rarityChances(base).epic);
    expect(nextPity({ epic: 4, legendary: 2 }, "rare", 6)).toEqual({ epic: 5, legendary: 3 });
    expect(nextPity({ epic: 4, legendary: 2 }, "epic", 6)).toEqual({ epic: 0, legendary: 3 });
    expect(nextPity({ epic: 4, legendary: 2 }, "legendary", 6)).toEqual({ epic: 0, legendary: 0 });
    expect(["common", "uncommon"]).toContain(rollRarity(base, () => 0.1));
  });

  it("соблюдает лимиты свойств и не даёт бафф и дебафф на один показатель", () => {
    const rarities: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
    for (let seed = 1; seed < 400; seed++) {
      const rarity = rarities[seed % rarities.length];
      const gear = rollGear({ type: seed % 2 ? "weapon" : "heavyArmor", weaponKind: "longsword", rarity, level: 8 }, sources, rs, seeded(seed));
      expect(gear.affixes.length).toBeLessThanOrEqual(AFFIX_LIMIT[rarity]);
      if (rarity === "common") expect(gear.affixes).toHaveLength(0);
      const keys = gear.affixes.flatMap(affixKeys);
      expect(new Set(keys).size).toBe(keys.length);
      expect(gear.identified).toBe(rarity !== "epic" && rarity !== "legendary");
      expect(!!gear.adjective).toBe(rarity === "epic" || rarity === "legendary");
    }
  });

  it("у редкого с двумя свойствами каждое слабее одного", () => {
    let pairs = 0;
    for (let seed = 1; seed < 300; seed++) {
      const gear = rollGear({ type: "ring", rarity: "rare", level: 3 }, {}, rs, seeded(seed));
      const attrs = gear.affixes.filter((a) => a.kind === "stat" && a.key.startsWith("attr:") && a.value > 0);
      if (gear.affixes.length === 2 && gear.affixes.every((a) => a.kind === "stat" && a.value > 0)) {
        pairs++;
        for (const a of attrs) if (a.kind === "stat") expect(a.value).toBe(1);
      }
      if (gear.affixes.length === 1) for (const a of attrs) if (a.kind === "stat") expect(a.value).toBe(2);
    }
    expect(pairs).toBeGreaterThan(0);
  });

  it("прилагательное склоняется по роду", () => {
    expect(GEAR_ADJECTIVES.find((a) => a.id === "Ржавый")?.forms).toEqual({ m: "Ржавый", f: "Ржавая", n: "Ржавое", pl: "Ржавые" });
    expect(GEAR_ADJECTIVES.find((a) => a.id === "Древний")?.forms.f).toBe("Древняя");
    expect(GEAR_ADJECTIVES.find((a) => a.id === "Большой")?.forms.pl).toBe("Большие");
    expect(gearItemName({ adjective: "Пафосный", baseName: "Кираса", gender: "f", upgrade: 2 })).toBe("Пафосная кираса +2");
  });

  it("таблица проклятий: фетиши и фобии на равных с изъянами, без удалённых строк", () => {
    expect(GEAR_CURSES.filter((c) => c.id.startsWith("fetish-"))).toHaveLength(27);
    expect(GEAR_CURSES.filter((c) => c.id.startsWith("phobia-"))).toHaveLength(28);
    expect(GEAR_CURSES.some((c) => /клаустрофобией|не можете снять/i.test(c.text))).toBe(false);
    expect(curseText({ id: "flaw-27" }, rs)).toContain("−2 км/ч");
  });

  it("действуют только два первых проклятия; надетое проклятое не снимается", () => {
    const items = [1, 2, 3].map((n) => gearItem(`c${n}`, { curse: { id: "flaw-27" }, equippedAt: n }, { slot: n === 1 ? "ring" : n === 2 ? "necklace" : "accessory" }));
    expect([...activeCurseItems(items)]).toEqual(["c1", "c2"]);
    const c = createCharacter(rs);
    const sheet = computeSheet(c, rs, items);
    expect(sheet.mods.speed).toBe(-4);
    expect(changeInventory(items, [], { kind: "unequip", itemId: "c3" })).toMatch(/Проклятый/);
  });

  it("свитки и камни работают через перетаскивание", () => {
    const bag: PlacedItem[] = [
      gearItem("g", { rarity: "epic", identified: false, curse: { id: "flaw-1" }, abilityId: "wand-web", maxCharges: 3 }, { chargesSpent: 2 }),
      { id: "s1", name: "Свиток", qty: 2, description: "", libraryId: gearToolLibraryId("identify"), position: { x: 4, y: 0 } },
      { id: "s2", name: "Свиток", qty: 1, description: "", libraryId: gearToolLibraryId("uncurse"), position: { x: 5, y: 0 } },
      { id: "s3", name: "Камень", qty: 1, description: "", libraryId: gearToolLibraryId("renewal"), position: { x: 6, y: 0 } },
      { id: "s4", name: "Камень", qty: 1, description: "", libraryId: gearToolLibraryId("soul"), position: { x: 7, y: 0 } },
    ];
    expect(applyGearTool(bag, "s3", "g")).toMatch(/распознай/);
    expect(applyGearTool(bag, "s1", "g")).toBeUndefined();
    expect(bag[0].gear?.identified).toBe(true);
    expect(bag.find((i) => i.id === "s1")?.qty).toBe(1);
    expect(applyGearTool(bag, "s2", "g")).toBeUndefined();
    expect(bag[0].gear?.curse).toBeUndefined();
    expect(applyGearTool(bag, "s3", "g")).toBeUndefined();
    expect(bag[0].chargesSpent).toBe(1);
    expect(applyGearTool(bag, "s4", "g")).toBeUndefined();
    expect(bag[0].gear?.maxCharges).toBe(4);
    expect(magicItemActions(bag[0])[0]?.charges).toBe(4);
  });

  it("улучшение тратит камни только из инвентаря и дорожает", () => {
    expect(upgradeCost("legendary", 10)).toBe(88);
    expect(upgradeCost("common", 1)).toBe(1);
    const bag: PlacedItem[] = [
      gearItem("w", { rarity: "rare" }, { type: "weapon", weaponKind: "longsword", name: "Меч" }),
      { id: "st", name: "Камень", qty: 4, description: "", libraryId: gearToolLibraryId("weaponStone"), position: { x: 4, y: 0 } },
    ];
    expect(upgradeGearItem(bag, "w")).toBeUndefined();
    expect(bag[0].gear?.upgrade).toBe(1);
    expect(bag[0].name).toBe("Меч +1");
    expect(bag.find((i) => i.id === "st")?.qty).toBe(1);
    expect(upgradeGearItem(bag, "w")).toMatch(/Нужно камней/);
  });

  it("невыполненное требование делит положительное пополам, отрицательное — нет", () => {
    const c = createCharacter(rs);
    const ring = gearItem("r", { requirements: { str: 18 }, affixes: [{ kind: "stat", key: "attr:dex", value: 3 }, { kind: "stat", key: "maxHp", value: -10 }] }, { slot: "ring" });
    const sheet = computeSheet(c, rs, [ring]);
    expect(sheet.unmetItems).toEqual(["r"]);
    expect(sheet.mods["attr:dex"]).toBe(1);
    expect(sheet.mods.maxHp).toBe(-10);
  });

  it("игрок не видит свойств нераспознанной вещи", () => {
    const item = gearItem("e", { rarity: "epic", identified: false, affixes: [{ kind: "stat", key: "ac", value: 2 }], curse: { id: "flaw-1" } });
    const view = playerItemView(item);
    expect(view.gear?.affixes).toEqual([]);
    expect(view.gear?.curse).toBeUndefined();
    expect(view.gear?.hidden).toBe(true);
  });

  it("урон оружия делится между типами и получает бонусы по типу и расе", () => {
    const weapon = gearItem("w", { damageTypes: ["fire", "cold"] }, { type: "weapon" });
    const parts = gearDamageParts([{ amount: 9, type: "slashing" }], weapon, { "dealt:fire": 2, "raceDamage:elf": -1 }, "elf");
    expect(parts).toEqual([{ type: "fire", amount: 6 }, { type: "cold", amount: 4 }]);
  });

  it("камень создания даёт вещь под выбранный слот, двуручное — с тяжёлым оружием", () => {
    for (let seed = 1; seed < 200; seed++) {
      for (const slot of Object.keys(CREATION_SLOTS) as (keyof typeof CREATION_SLOTS)[]) {
        const base = creationBase(slot, seeded(seed));
        expect(CREATION_SLOTS[slot].types).toContain(base.type);
        if (base.type === "weapon" || base.type === "twoHandedWeapon") {
          const kind = WEAPON_KINDS.find((k) => k.id === base.weaponKind)!;
          expect(kind).toBeDefined();
          expect(kind.id).not.toBe("unarmed");
          if (base.type === "weapon") expect(kind.id).not.toMatch(/^great/);
        }
        expect(isTwoHanded({ id: "x", name: "", qty: 1, description: "", type: base.type })).toBe(base.type === "twoHandedWeapon");
      }
    }
    const stone = { id: "s", name: "", qty: 1, description: "", libraryId: gearToolLibraryId("creation") };
    expect(toolBlocker("creation", gearItem("g", {}))).toMatch(/выбери слот/);
    expect(stone.libraryId).toBe("gear:creation");
  });
});

describe("Баланс доспехов", () => {
  it.each([["clothing", 6], ["lightArmor", 5], ["mediumArmor", 4], ["heavyArmor", 3]] as const)(
    "%s — карточка и лист дают одинаковый бонус", (type, expected) => {
      const item = gearItem("a", { affixes: [
        { kind: "stat", key: "attr:luck", value: 6 },
        { kind: "stat", key: "attr:int", value: -6 },
      ] }, { type, slot: "torso" });
      const sheet = computeSheet(createCharacter(rs), rs, [item]);
      expect(sheet.mods["attr:luck"]).toBe(expected);
      expect(sheet.mods["attr:int"]).toBe(-6);
      expect(gearLines(item, rs, true)[0].text).toContain("+" + expected);
    });

  it("сопоставляет навык с характеристикой, игнорирует штраф и учитывает силу бонуса", () => {
    const gear = gearItem("m", { requirements: { str: 12 }, affixes: [
      { kind: "stat", key: "attr:str", value: -8 },
      { kind: "stat", key: "attr:luck", value: 3 },
      { kind: "stat", key: "skill:acrobatics", value: 4 },
    ] }).gear!;
    expect(itemRequirements(gearItem("old", gear, { type: "mediumArmor" }), rs)).toEqual({ luck: 12 });
    realignRequirements(gear, "mediumArmor", rs);
    expect(gear.requirements).toEqual({ luck: 12 });
    expect(mainGearAttribute(gear.affixes.slice(2), rs)).toBe("dex");
  });

  it("только легендарная броня на уровне 20 и выше требует 20 Силы", () => {
    expect(heavyStrength(1, "common")).toBe(5);
    expect(heavyStrength(19, "legendary")).toBe(19);
    expect(heavyStrength(100, "epic")).toBe(18);
    expect(heavyStrength(100, "legendary")).toBe(20);
    const gear = rollGear({ type: "heavyArmor", level: 20, rarity: "legendary" }, {}, rs, seeded(44));
    expect(gear.requirements).toEqual({ str: 20 });
  });

  it("разрешает надеть броню без нужной Силы и делит бонусы пополам после поправки на вес", () => {
    const item = gearItem("h", { rarity: "legendary", itemLevel: 20, affixes: [
      { kind: "stat", key: "attr:str", value: 6 },
    ] }, { type: "heavyArmor", armor: { base: 18, dexCap: 0 } });
    const equip = { kind: "equip", itemId: "h", slot: "torso" } as const;
    const bag = [item];
    expect(changeInventory(bag, [], equip)).toBeUndefined();
    expect(bag[0].slot).toBe("torso");
    const c = createCharacter(rs);
    c.attributes.str = 19;
    const sheet = computeSheet(c, rs, bag);
    expect(sheet.unmetItems).toContain("h");
    expect(sheet.mods["attr:str"]).toBe(1);
    expect(gearLines(bag[0], rs, false)[0].text).toContain("+1");
    expect(sheet.armorClass).toBe(18);
    c.attributes.str = 20;
    expect(computeSheet(c, rs, bag).mods["attr:str"]).toBe(3);
    expect(itemRequirements({ ...item, gear: undefined, issuedLevel: 20 })).toEqual({ str: 12 });
    expect(itemRequirements({ ...item, gear: undefined, issuedLevel: 20, armorRarity: "epic" })).toEqual({ str: 18 });
  });
});
