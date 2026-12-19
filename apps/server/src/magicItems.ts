import { randomUUID } from "node:crypto";
import {
  createEffect, effectNotation, effectVars, formatMod, formulaValue, hasCheck, isValidDice, itemConeContains, itemRange, itemTargetInRange, rollMax,
  removeLasting, resolveCombos, runEffects, runImmediateEffects, saveAttribute, scheduleEffects, tokenSide, withModifier,
  defaultRuleset as rs, type Character, type ComputedSheet, type Effect, type EffectHost,
  type MagicItemAction, type MagicItemUseInput, type Point, type SummonTemplate, type TableState, type Token,
} from "@dnd/engine";

interface MagicActor {
  characterId: string;
  name: string;
  turn: number;
  gm: boolean;
  spellPower: number;
  caster: MagicTarget;
}

interface MagicTarget {
  body: Character;
  sheet: ComputedSheet;
}

interface MagicWorld {
  table: TableState;
  get: (token: Token) => MagicTarget | undefined;
  apply: (token: Token, effects: Effect[], source: string, scheduled?: boolean) => void;
  applySelf: (effects: Effect[], source: string, scheduled?: boolean, target?: Token) => void;
  move: (token: Token, point: Point) => void;
  summon: (origin: Token) => string | undefined;
  summonSpell: (origin: Token, spec: SummonTemplate) => (() => void) | string;
  message: (id: string, text: string) => void;
  conjure: (item: string, quantity: number) => string | undefined;
  alter: (token: Token, change: (body: Character) => void) => void;
  zone: (zone: Omit<SpellZone, "id" | "ownerId" | "mapUrl" | "until" | "concentrationId" | "affected">, turns: number) => void;
  log: EffectHost;
}

export interface SpellZone {
  id: string;
  ownerId: string;
  mapUrl: string;
  center: Point;
  name: string;
  radius: number;
  triggers: "enter" | "turn" | "both";
  until: number;
  concentrationId?: string;
  effects: Effect[];
  save?: { attribute: string; dc: number };
  affected: Record<string, number>;
}

export function spellZoneEffects(zone: SpellZone, sheet: ComputedSheet, name: string, host: EffectHost): Effect[] {
  const save = zone.save;
  const attr = saveAttribute(save?.attribute ?? "");
  const bonus = (sheet.attributeById[attr]?.mod ?? 0) + (sheet.mods.save ?? 0) + (sheet.mods[`save:${attr}`] ?? 0);
  const failed = !save || host.roll(`${zone.name} → ${name}: спасбросок СЛ ${save.dc}`, withModifier(rs.checkDie, bonus)) < save.dc;
  return zone.effects.flatMap((effect) => {
    if (effect.when !== "always" && effect.when !== (failed ? "success" : "failure")) return [];
    const result = { ...effect, to: "self" as const, concentrationId: zone.concentrationId };
    if (failed || effect.kind !== "damage" || !effect.halfOnSave || !isValidDice(effect.dice)) return [result];
    const value = host.roll(`${zone.name} → ${name}: урон до спасброска`, effect.dice);
    return [{ ...result, dice: "", bonus: String(Math.floor(value / 2)) }];
  });
}

function prepareProcedure(action: MagicItemAction, input: MagicItemUseInput, source: string, actor: MagicActor, world: MagicWorld, origin?: Token): (() => void) | string | undefined {
  const procedure = action.procedure;
  if (!procedure) return;
  const { table, log } = world;
  const target = table.tokens.find((token) => token.id === input.targetId && (actor.gm || !token.hidden));
  const selected = input.targetId === "self" ? actor.caster : target ? world.get(target) : undefined;
  const apply = (effects: Effect[]) => target ? world.apply(target, effects, source, true) : world.applySelf(effects, source, true);
  if (procedure.kind === "conjure") {
    const error = world.conjure(procedure.item, procedure.quantity);
    return error ?? (() => log.note(`${source}: создано предметов — ${procedure.quantity}`));
  }
  if (procedure.kind === "guided") {
    if (!actor.gm) return "Для этого заклинания мастер должен указать исход на листе заклинателя";
    const message = typeof input.message === "string" ? input.message.trim().slice(0, 500) : "";
    if (!message) return procedure.instruction;
    if (input.choice && !log.libraryStatus?.(input.choice)) return "Шаблон эффекта отсутствует в библиотеке";
    if (input.targetId && !selected) return "Выбери доступную цель";
    return () => {
      const chosen = input.choice ? [createEffect({ kind: "status", key: input.choice })] : [];
      const effects = action.skill?.effects.filter((effect) => effect.to === "target").map((effect) => ({ ...effect, to: "self" as const })) ?? [];
      if (chosen.length || effects.length) apply([...effects, ...chosen]);
      world.message(actor.characterId, `${source} · решение мастера: ${message}`);
      log.note(`${source}: ${message}`);
    };
  }
  if (procedure.kind === "message") {
    const message = typeof input.message === "string" ? input.message.trim().slice(0, 500) : "";
    if (!target?.characterId || !message || !itemTargetInRange({ ...action, range: procedure.range }, origin, target, table, actor.gm)) return "Выбери получателя и введи послание";
    return () => {
      if (selected?.sheet.conditions.includes("mind-shielded")) return log.note(`${source}: разум получателя защищён`);
      world.message(target.characterId!, `${actor.name} · ${source}: ${message}`);
      log.note(`${source}: послание доставлено`);
    };
  }
  if (procedure.kind === "dispel") {
    if (!selected || (target && (!target.characterId || !itemTargetInRange(action, origin, target, table, actor.gm)))) return "Выбери персонажа в пределах дальности";
    const name = typeof input.choice === "string" ? input.choice.trim().toLowerCase() : "";
    if (!name) return "Введи название эффекта, который нужно снять";
    const status = selected.body.statusEffects?.find((effect) => [effect.id, effect.name.toLowerCase()].includes(name));
    const buff = selected.body.buffs?.find((effect) => [effect.id, effect.label.toLowerCase(), effect.source.toLowerCase()].includes(name));
    if (!status && !buff) return "На цели нет такого эффекта";
    if (procedure.curse && !/проклят|сглаз|curse|hex/i.test([status?.name, status?.libraryId, buff?.source].join(" "))) return "Выбранный эффект не относится к проклятиям";
    const alter = (body: Character) => {
      if (status) body.statusEffects = body.statusEffects?.filter(({ id }) => id !== status.id);
      else if (buff) removeLasting(body, buff.id);
    };
    return () => {
      if (target) world.alter(target, alter);
      else alter(actor.caster.body);
      log.note(`${source}: снят эффект «${status?.name ?? buff?.label}»`);
    };
  }
  const point = input.point;
  if (!origin || !table.map || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
    point.x < 0 || point.y < 0 || point.x > table.map.width || point.y > table.map.height) return "Выбери точку на карте";
  const range = procedure.kind === "teleport" ? procedure.range : action.skill?.castRange ?? action.skill?.radius ?? action.range ?? 18;
  if (itemRange(origin, point, table.metersPerPixel) > range) return "Точка за пределами дальности";
  if (procedure.kind === "zone") {
    const vars = effectVars(actor.caster.body, actor.caster.sheet);
    const skill = action.skill;
    const effects = (skill?.effects ?? action.effects?.map((effect) => createEffect(effect)) ?? [])
      .filter((effect) => effect.kind !== "exchange")
      .map((effect) => ({ ...effect, ...(effect.bonus && { bonus: String(formulaValue(effect.bonus, vars)) }) }));
    const save = skill?.save ? { attribute: skill.save, dc: (formulaValue(skill.saveDc, vars) || 10) + (actor.caster.sheet.mods.spellSaveDc ?? 0) } : action.save;
    return () => world.zone({ center: point, name: source, radius: procedure.radius, triggers: procedure.triggers, effects, save }, procedure.turns);
  }
  if (table.tokens.some((token) => token.id !== origin.id && itemRange(token, point, table.metersPerPixel) < 0.75)) return "Точка занята";
  const passenger = procedure.passenger && target && target.id !== origin.id ? target : undefined;
  if (passenger && (!passenger.characterId || (tokenSide(origin) !== tokenSide(passenger) && !actor.gm) || itemRange(origin, passenger, table.metersPerPixel) > 1.5)) return "Пассажир должен быть союзником рядом с заклинателем";
  const destination = passenger && { x: point.x + passenger.x - origin.x, y: point.y + passenger.y - origin.y };
  if (destination && (destination.x < 0 || destination.y < 0 || destination.x > table.map.width || destination.y > table.map.height ||
    table.tokens.some((token) => token.id !== passenger?.id && token.id !== origin.id && itemRange(token, destination, table.metersPerPixel) < 0.75))) return "У точки назначения нет места для пассажира";
  return () => {
    world.move(origin, point);
    if (passenger && destination) world.move(passenger, destination);
    log.note(`${source}: перемещение на ${Math.round(itemRange(origin, point, table.metersPerPixel) * 10) / 10} м`);
  };
}

function knockedBack(table: TableState, origin: Token, token: Token, meters: number): Point {
  const dx = token.x - origin.x;
  const dy = token.y - origin.y;
  const distance = Math.hypot(dx, dy);
  if (!distance) return token;
  const scale = meters / table.metersPerPixel / distance;
  return {
    x: Math.min(table.map?.width ?? Infinity, Math.max(0, token.x + dx * scale)),
    y: Math.min(table.map?.height ?? Infinity, Math.max(0, token.y + dy * scale)),
  };
}

function passesCheck(action: MagicItemAction, target: MagicTarget, log: EffectHost, title: string): boolean {
  if (action.attack !== undefined) {
    return log.roll(`${title}: атака против КД ${target.sheet.armorClass}`, withModifier(rs.checkDie, action.attack)) >= target.sheet.armorClass;
  }
  if (action.save) {
    const { attribute, dc } = action.save;
    const name = rs.attributes.find((entry) => entry.id === attribute)?.name ?? attribute;
    const id = saveAttribute(attribute);
    const bonus = (target.sheet.attributeById[id]?.mod ?? 0) + (target.sheet.mods.save ?? 0) + (target.sheet.mods[`save:${id}`] ?? 0);
    return log.roll(`${title}: спасбросок ${name} ${formatMod(bonus)}, СЛ ${dc}`, withModifier(rs.checkDie, bonus)) < dc;
  }
  return true;
}

export function prepareMagicUse(action: MagicItemAction, input: MagicItemUseInput, source: string, actor: MagicActor, world: MagicWorld): (() => void) | string {
  const { table, log } = world;
  const origin = table.tokens.find((token) => token.characterId === actor.characterId);
  if (action.procedure) return prepareProcedure(action, input, source, actor, world, origin) ?? "Неизвестный способ применения";
  if (action.skill) return prepareScroll(action, input, source, actor, world, origin);
  if (action.summon) {
    if (!origin || actor.turn < 1) return "Для призыва начни бой и поставь токен владельца на стол";
    return world.summonSpell(origin, action.summon);
  }
  if (action.special === "rats") {
    if (!origin || !table.map || actor.turn < 1) return "Для призыва начни бой и поставь токен владельца на карту";
    return () => {
      const failure = world.summon(origin);
      if (failure) throw new Error(failure);
    };
  }
  const target = table.tokens.find((token) => token.id === input.targetId);
  if (!target || target.characterId === actor.characterId || !itemTargetInRange(action, origin, target, table, actor.gm)) {
    return "Выбери доступную цель в пределах дальности";
  }
  const text = typeof input.message === "string" ? input.message.trim().slice(0, 500) : "";
  if (action.special === "message" && (!target.characterId || !text)) return "Выбери персонажа и введи послание";
  const area = action.targets === "cone" || action.targets === "line" || action.targets === "circle";
  if (area && (!origin || (action.targets !== "circle" && target.x === origin.x && target.y === origin.y))) return "Выбери направление эффекта";
  const candidates = area && origin ? table.tokens.filter((token) => token.characterId !== actor.characterId &&
    itemTargetInRange(action.areaRadius ? { ...action, range: undefined } : action, origin, token, table, actor.gm) &&
    scrollArea(action, origin, target, token, table.metersPerPixel)) : [target];
  const seen = new Set<string>();
  const targets = candidates.filter((token) => {
    const key = token.characterId ?? token.id;
    if (seen.has(key) || !world.get(token)) return false;
    seen.add(key);
    return true;
  });
  if (!targets.length) return "Здесь нет целей с игровыми показателями";

  return () => {
    const selected = action.variants?.length
      ? action.variants[log.roll(`${source}: случайный эффект`, `1d${action.variants.length}`) - 1]
      : action.effects ?? [];
    for (const token of targets) {
      const body = world.get(token);
      if (!body) continue;
      const title = `${source} → ${token.name}`;
      if (action.special === "message" || action.special === "thoughts") {
        if (body.sheet.conditions.includes("mind-shielded")) {
          world.message(actor.characterId, `${title}: разум защищён.`);
        } else if (action.special === "message" && token.characterId) {
          world.message(token.characterId, `${actor.name} · ${source}: ${text}`);
        } else if (passesCheck(action, body, log, title)) {
          const conditions = body.sheet.conditions.map((key) => rs.conditions.find((condition) => condition.id === key)?.name ?? key);
          world.message(actor.characterId, `${title}: HP ${body.body.hp}/${body.sheet.maxHp}, ${conditions.join(", ") || "без состояний"}.`);
        }
        continue;
      }

      const hits = passesCheck(action, body, log, title);
      if (!hits && !action.save) continue;
      const effects = selected.flatMap((effect) => {
        if (!hits && (effect.kind !== "damage" || action.saveHalf === false || effect.delay || effect.every)) return [];
        if (!hits && effect.dice) {
          const amount = log.roll(`${title}: урон до спасброска`, effect.dice);
          return [createEffect({ ...effect, dice: "", bonus: String(Math.floor((amount + actor.spellPower) / 2)) })];
        }
        const spellBonus = effect.kind === "damage" && actor.spellPower ? { bonus: String(actor.spellPower) } : {};
        return [createEffect({ ...effect, ...spellBonus })];
      });
      if (effects.length) world.apply(token, effects, source, effects.some((effect) => !!(effect.delay || effect.every)));
      if (hits && action.onHitSelf?.length) world.applySelf(action.onHitSelf.map((effect) => createEffect(effect)), source);
      if (hits && action.push && origin) world.move(token, knockedBack(table, origin, token, action.push));
    }
  };
}

function scrollArea(action: MagicItemAction, origin: Token, aim: Token | undefined, token: Token, scale: number): boolean {
  if (action.targets === "circle") return action.areaRadius && aim ? itemRange(aim, token, scale) <= action.areaRadius : true;
  if (!aim) return false;
  if (action.targets === "one") return token.id === aim.id;
  if (action.targets === "cone") return itemConeContains(origin, aim, token);
  const dx = aim.x - origin.x, dy = aim.y - origin.y;
  if (action.targets === "frontBack") {
    return itemConeContains(origin, aim, token) ||
      itemConeContains(origin, { x: origin.x - dx, y: origin.y - dy }, token);
  }
  const x = token.x - origin.x, y = token.y - origin.y;
  return x * dx + y * dy > 0 && Math.abs(x * dy - y * dx) * scale <= Math.hypot(dx, dy) * Math.max(0.75, token.size / 2);
}

function prepareScroll(action: MagicItemAction, input: MagicItemUseInput, source: string, actor: MagicActor, world: MagicWorld, origin?: Token): (() => void) | string {
  const skill = action.skill!;
  const { table, log } = world;
  let summon: (() => void) | undefined;
  if (skill.summon) {
    if (!origin || actor.turn < 1) return "Для призыва начни бой и поставь токен владельца на стол";
    const prepared = world.summonSpell(origin, skill.summon);
    if (typeof prepared === "string") return prepared;
    summon = prepared;
    if (!action.targets) return () => {
      prepared();
      world.applySelf(skill.effects.filter((effect) => effect.to === "self" && effect.when !== "failure"), source, true);
      if (skill.note) log.note(`${source}: ${skill.note}`);
    };
  }
  if (!action.targets || (input.targetId === "self" && action.selfAllowed)) return () => {
    world.applySelf(resolveCombos(skill.effects, actor.caster.body, actor.caster.body).filter((effect) => effect.when !== "failure" &&
      (effect.to === "self" || input.targetId === "self")).map((effect) => ({ ...effect, to: "self" })), source, true);
    if (skill.note) log.note(`${source}: ${skill.note}`);
  };
  const aim = table.tokens.find((token) => token.id === input.targetId && token.characterId !== actor.characterId);
  if (!origin || ((action.targets !== "circle" || action.areaRadius) && (!aim || !itemTargetInRange(action, origin, aim, table, actor.gm)))) {
    return "Поставь токен владельца и выбери доступную цель";
  }
  const seen = new Set<string>();
  const exchanges = skill.effects.some((effect) => effect.kind === "exchange");
  // Область с указанной стороной задевает только врагов или только союзников того, кто действует.
  const sided = skill.shape !== "single" && skill.targetSide && skill.targetSide !== "any" ? skill.targetSide : undefined;
  const foe = (token: Token) => tokenSide(token) === "enemy";
  const targets = table.tokens.flatMap((token) => {
    const id = token.characterId ?? token.id;
    if (id === actor.characterId || seen.has(id) || (exchanges && !token.characterId) ||
      (sided && (foe(token) === foe(origin)) !== (sided === "allied")) ||
      !itemTargetInRange(action.areaRadius ? { ...action, range: undefined } : action, origin, token, table, actor.gm) ||
      !scrollArea(action, origin, aim, token, table.metersPerPixel)) return [];
    const target = world.get(token);
    if (!target) return [];
    seen.add(id);
    return [{ token, target }];
  });
  if (!targets.length) return "Нет доступных целей в области заклинания";
  if (skill.effects.some(({ kind }) => kind === "revive" || kind === "stabilize") &&
    targets.every(({ target }) => target.body.hp > 0)) return "Выбери цель с 0 HP";
  const vars = effectVars(actor.caster.body, actor.caster.sheet);
  const notation = skill.damage !== "none" ? effectNotation({ dice: skill.dice, bonus: skill.damageBonus }, vars) : "";
  if (skill.damage !== "none" && skill.dice && !isValidDice(skill.dice)) return "Проверь кости урона заклинания";
  const dc = (formulaValue(skill.saveDc, vars) || 10) + (actor.caster.sheet.mods.spellSaveDc ?? 0);
  const check = hasCheck(skill);
  const selected = (success: boolean) => skill.effects.filter((effect) =>
    effect.when === "always" || effect.when === (success ? "success" : "failure"));

  return () => {
    summon?.();
    const attack = skill.attack ? log.roll(`${source}: атака`, withModifier(rs.checkDie,
      skill.attackMod + (action.ownSpell ? 0 : actor.caster.sheet.skillById.magic?.bonus ?? 0) + (actor.caster.sheet.mods.attack ?? 0) +
      (actor.caster.sheet.mods.spellAttack ?? 0))) : undefined;
    const contest = skill.contest ? log.roll(`${source}: состязание`, withModifier(rs.checkDie,
      actor.caster.sheet.skillById[skill.contest]?.bonus ?? 0)) : undefined;
    let damage = 0;
    if (notation && isValidDice(notation)) {
      const rolled = skill.damage === "max" ? rollMax(notation).total : log.roll(`${source}: урон`, notation);
      const spellPower = /\bspell_power\b/.test(skill.damageBonus) ? 0 : actor.spellPower;
      damage = Math.max(0, rolled + spellPower);
      if (skill.damage === "half") damage = Math.floor(damage / 2);
      if (skill.split) damage = Math.floor(damage / targets.length);
    }
    let outcome: { success: boolean; token: Token; effects: Effect[] } | undefined;
    const damageRolls = new Map<string, number>();
    for (const { token, target } of targets) {
      const hit = attack === undefined || attack >= target.sheet.armorClass;
      const saveId = saveAttribute(skill.save);
      const save = hit && skill.save ? log.roll(`${token.name}: спасбросок СЛ ${dc}`, withModifier(rs.checkDie,
        (target.sheet.attributeById[saveId]?.mod ?? 0) + (target.sheet.mods.save ?? 0) + (target.sheet.mods[`save:${saveId}`] ?? 0))) : undefined;
      const defense = hit && contest !== undefined && (save === undefined || save < dc) ? log.roll(`${token.name}: состязание`,
        withModifier(rs.checkDie, target.sheet.skillById[skill.contest]?.bonus ?? 0)) : undefined;
      const success = !check || (hit && (save === undefined || save < dc) && (defense === undefined || (contest ?? 0) >= defense));
      const chosen = resolveCombos(selected(success), actor.caster.body, target.body);
      if (!outcome || (success && !outcome.success)) outcome = { success, token, effects: chosen };
      const repeat = skill.save && /:(hold-person|hold-monster|slow|blindness-deafness|confusion)$/.test(skill.id)
        ? { attribute: skill.save, dc, group: randomUUID() } : undefined;
      const effects: Effect[] = chosen.filter((effect) => effect.to === "target" && effect.kind !== "exchange")
        .flatMap((effect) => {
          const applied = { ...effect, to: "self" as const, bonus: effect.bonus ? String(formulaValue(effect.bonus, vars)) : "",
            ...(repeat && (effect.kind === "condition" || effect.kind === "modifier" || effect.kind === "status") && { saveEnds: repeat }) };
          if (effect.kind !== "damage" || effect.delay || effect.every) return [applied];
          if (effect.halfOnSave && !hit) return [];
          const notation = effectNotation(effect, vars);
          if (!notation || !isValidDice(notation)) return [];
          let amount = damageRolls.get(effect.id);
          if (amount === undefined) {
            amount = log.roll(`${source}: урон`, notation);
            damageRolls.set(effect.id, amount);
          }
          if (effect.halfOnSave && save !== undefined && save >= dc) amount = Math.floor(amount / 2);
          return [{ ...applied, dice: "", bonus: String(amount) }];
        });
      if (success && damage) effects.unshift(createEffect({ kind: "damage", bonus: String(damage), damageType: skill.damageType }));
      if (effects.length) world.apply(token, effects, source, true);
      if (effects.some((effect) => effect.kind === "damage" && effect.drain)) {
        const remaining = world.get(token)?.body.hp ?? target.body.hp;
        const healing = Math.floor((target.body.hp - remaining) / 2);
        if (healing > 0) world.applySelf([createEffect({ kind: "heal", dice: String(healing) })], source, false);
      }
      const exchange = chosen.filter((effect) => effect.to === "target" && effect.kind === "exchange");
      if (exchange.length) world.applySelf(exchange, source, true, token);
    }
    if (outcome) {
      const effects = outcome.effects.filter((effect) => effect.to === "self");
      if (effects.length) world.applySelf(effects, source, true, outcome.token);
    }
    if (skill.note) log.note(`${source}: ${skill.note}`);
  };
}

export function applyMagicToBody(target: MagicTarget, effects: Effect[], source: string, log: EffectHost, scheduled = false,
  recipient?: { id: string; name: string }): void {
  const host = { ...log, sheet: log.sheet ?? (() => target.sheet) };
  if (scheduled) {
    const queued = effects.filter((effect) => effect.delay || effect.every || effect.kind === "exchange");
    const immediate = effects.filter((effect) => !queued.includes(effect));
    runImmediateEffects(target.body, rs, immediate, source, host);
    scheduleEffects(target.body, queued, source, recipient);
    runEffects(target.body, rs, host);
  } else runImmediateEffects(target.body, rs, effects, source, host);
}
