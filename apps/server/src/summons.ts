import { randomUUID } from "node:crypto";
import {
  applyDamage, computeSheet, createCharacter, defaultRuleset as rules, effectNotation, effectVars, formulaValue, getAbilityPoints, setAbilityPoints,
  hasCheck, isSummonFrame, isValidDice, nextTurn, normalizeAction, roll, rollMax, runEffects, scheduleEffects, SUMMON_TOKEN_COLORS, withModifier,
  type Character, type ComputedSheet, type Effect, type Point, type RollLogEntry,
  type StoredCharacter, type SummonAppearance, type SummonCheck, type SummonCommand, type SummonSkill, type TableState, type Token,
} from "@dnd/engine";

interface Actor {
  gm: boolean;
  playerId?: string;
}

interface Summon {
  token: Token;
  ownerId: string;
  kind: "object" | "familiar";
  born: number;
  expires: number | null;
  interval: number;
  skills: SummonSkill[];
  maxHp: number;
  maxMp: number;
  ac: number;
  body: Character;
  acted?: number;
  moved?: number;
}

interface Pending extends SummonCheck {
  playerId: string;
  ownerId: string;
  targetId: string;
  damage: number;
  success: Effect[];
  failure: Effect[];
  source: string;
  self?: { group: string; id: string; success: Effect[]; failure: Effect[] };
}

export interface SummonBattleState {
  units: Summon[];
  checks: Pending[];
}

interface Host {
  table: () => TableState;
  get: (id: string) => StoredCharacter | undefined;
  sheet: (entry: StoredCharacter) => ComputedSheet;
  save: (entry: StoredCharacter, character: Character) => void;
  log: (entry: RollLogEntry) => void;
}

const bounded = (value: unknown, fallback: number, min = 0, max = 1000) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const distance = (a: Point, b: Point, scale: number) => Math.hypot(a.x - b.x, a.y - b.y) * scale;
const spends = (value: number) => Math.max(0, Math.trunc(value));
const skillRadius = (skill: SummonSkill) => bounded(skill.radius, 0) || 1.5;
const needsTarget = (skill: SummonSkill) =>
  hasCheck(skill) || skill.damage !== "none" || skill.effects.some((effect) => effect.to === "target");
const isTokenColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function cleanAppearance(appearance: SummonAppearance | undefined): SummonAppearance | undefined {
  if (!appearance || !isSummonFrame(appearance.frame)) return;
  const { frame, color, portraitCrop } = appearance;
  const avatar = typeof appearance.avatar === "string" && appearance.avatar.length <= 400_000 &&
    /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(appearance.avatar)
    ? appearance.avatar : undefined;
  const aspect = bounded(portraitCrop?.aspect, 1, 1 / 512, 512);
  const zoom = bounded(portraitCrop?.zoom, 1, 1, 4);
  const maxX = (zoom * Math.max(1, aspect) - 1) / 2;
  const maxY = (zoom * Math.max(1, 1 / aspect) - 1) / 2;
  return {
    frame, avatar, color: isTokenColor(color) ? color : undefined,
    portraitCrop: avatar && portraitCrop ? {
      aspect, zoom, x: bounded(portraitCrop.x, 0, -maxX, maxX), y: bounded(portraitCrop.y, 0, -maxY, maxY),
    } : undefined,
  };
}

export class SummonBattle {
  constructor(public state: SummonBattleState, private host: Host) {}

  tokens(actor: Actor): Token[] {
    return this.state.units.map((unit) => {
      const turn = unit.body.turn ?? unit.born;
      return {
        ...unit.token,
        summon: {
          ownerCharacterId: this.controls(unit, actor) ? unit.ownerId : undefined,
          kind: unit.kind, hp: unit.body.hp, maxHp: unit.maxHp, ac: this.sheet(unit).armorClass, turn,
          mp: unit.body.mp, maxMp: unit.maxMp,
          radius: unit.kind === "object" ? skillRadius(unit.skills[0]) : undefined,
          nextIn: unit.kind === "object" ? unit.interval - (turn - unit.born) % unit.interval : undefined,
          expiresIn: unit.expires === null ? undefined : Math.max(0, unit.expires - turn),
          acted: unit.acted === turn,
          skills: this.controls(unit, actor) && unit.kind === "familiar"
            ? unit.skills.map((skill) => ({
              id: skill.id, name: skill.name, mp: skill.mp, shape: skill.shape,
              radius: skillRadius(skill), needsTarget: skill.shape === "single" && needsTarget(skill),
            }))
            : undefined,
        },
      };
    });
  }

  checks(actor: Actor): SummonCheck[] {
    return this.state.checks
      .filter((check) => actor.gm || check.playerId === actor.playerId)
      .map(({ id, skill, target, detail }) => ({ id, skill, target, detail }));
  }

  command(actor: Actor, command: SummonCommand): string | undefined {
    switch (command.kind) {
      case "place":
        return this.place(actor, command);
      case "resolve": {
        const check = this.state.checks.find((entry) => entry.id === command.id);
        if (!check || (!actor.gm && check.playerId !== actor.playerId)) return "Проверка уже закрыта или недоступна.";
        if (typeof command.success !== "boolean") return "Укажи исход проверки.";
        this.state.checks = this.state.checks.filter((entry) => entry !== check);
        this.apply(check.targetId, check.source, command.success ? check.damage : 0, command.success ? check.success : check.failure);
        if (check.self) {
          const self = check.self;
          const remaining = this.state.checks.filter((entry) => entry.self?.group === self.group);
          if (command.success || !remaining.length) {
            for (const entry of remaining) delete entry.self;
            this.apply(self.id, check.source, 0, command.success ? self.success : self.failure);
          }
        }
        return;
      }
      case "dismiss":
      case "hp":
      case "color":
      case "skill": {
        const unit = this.state.units.find((entry) => entry.token.id === command.id);
        if (!unit || !this.controls(unit, actor)) return "Этот призыв недоступен.";
        if (command.kind === "dismiss") {
          this.remove(unit);
          return;
        }
        if (command.kind === "color") {
          if (!isTokenColor(command.color)) return "Выбери цвет токена.";
          unit.token.color = command.color;
          if (unit.token.summonAppearance) unit.token.summonAppearance.color = command.color;
          return;
        }
        if (command.kind === "hp") {
          if (!actor.gm || !Number.isFinite(command.amount)) return "HP призыва меняет мастер.";
          if (command.amount < 0) applyDamage(unit.body, this.sheet(unit), -Math.trunc(command.amount));
          else unit.body.hp = Math.min(unit.maxHp, unit.body.hp + Math.trunc(command.amount));
          if (!unit.body.hp) this.remove(unit);
          return;
        }
        return this.useSkill(unit, command);
      }
      default:
        return "Неизвестная команда призыва.";
    }
  }

  move(actor: Actor, id: string, point: Point): boolean | undefined {
    const unit = this.state.units.find((entry) => entry.token.id === id);
    if (!unit) return;
    if (!this.controls(unit, actor) || unit.kind !== "familiar" || !this.onMap(point)) return false;
    const step = distance(unit.token, point, this.host.table().metersPerPixel);
    const moved = (unit.moved ?? 0) + step;
    if (!actor.gm && moved > (unit.token.speed ?? 0) + 0.001) return false;
    Object.assign(unit.token, point);
    unit.moved = moved;
    return true;
  }

  onTurn(ownerId: string, turn: number): boolean {
    let changed = false;
    for (const unit of [...this.state.units]) {
      const previous = unit.body.turn ?? unit.born;
      if (unit.ownerId !== ownerId || turn === previous || !this.state.units.includes(unit)) continue;
      changed = true;
      if (turn <= 0 || turn < previous || (unit.expires !== null && (turn > unit.expires || (unit.kind === "familiar" && turn === unit.expires)))) {
        this.remove(unit);
        continue;
      }
      unit.body.turn = turn - 1;
      unit.moved = 0;
      nextTurn(unit.body, rules, this.effectHost(unit.token.name, unit));
      if (!unit.body.hp) {
        this.remove(unit);
        continue;
      }
      const age = turn - unit.born;
      if (unit.kind === "object" && age > 0 && age % unit.interval === 0) {
        this.activate(unit, unit.skills[0], this.targets(unit, unit.skills[0]));
      }
      if (unit.expires === turn) this.remove(unit);
    }
    if (turn <= 0) {
      const tokenIds = new Set(this.host.table().tokens.filter((token) => token.characterId === ownerId).map((token) => token.id));
      const checks = this.state.checks.filter((check) => check.ownerId !== ownerId && !tokenIds.has(check.targetId));
      changed ||= checks.length !== this.state.checks.length;
      this.state.checks = checks;
    }
    return changed;
  }

  clear(ownerId?: string) {
    const old = this.state.units.length;
    if (ownerId === undefined) {
      const changed = old > 0 || this.state.checks.length > 0;
      this.state.units = [];
      this.state.checks = [];
      return changed;
    }
    for (const unit of this.state.units.filter((entry) => entry.ownerId === ownerId)) this.remove(unit);
    const checks = this.state.checks.length;
    this.state.checks = this.state.checks.filter((entry) => entry.ownerId !== ownerId);
    return this.state.units.length !== old || this.state.checks.length !== checks;
  }

  private controls(unit: Summon, actor: Actor) {
    return actor.gm || unit.token.ownerPlayerId === actor.playerId;
  }

  private onMap(point: Point | undefined): point is Point {
    const { width, height } = this.host.table().map ?? { width: 2000, height: 2000 };
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
      point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height;
  }

  private place(actor: Actor, command: Extract<SummonCommand, { kind: "place" }>): string | undefined {
    const owner = typeof command.characterId === "string" ? this.host.get(command.characterId) : undefined;
    if (!owner || (!actor.gm && owner.playerId !== actor.playerId)) return "Анкета владельца недоступна.";
    const c = owner.character;
    const turn = c.turn ?? 0;
    if (turn < 1) return "Начни бой в анкете владельца.";
    const ability = Array.isArray(c.abilities) ? c.abilities.find((entry) => entry?.id === command.abilityId) : undefined;
    const spec = ability?.summon;
    if (!ability || (spec?.kind !== "object" && spec?.kind !== "familiar")) return "Способность призыва не найдена.";
    const placement = normalizeAction(ability);
    const origin = this.host.table().tokens.find((token) => token.characterId === c.id && (actor.gm || !token.hidden));
    if (!origin) return "Поставь токен владельца на стол.";
    const { point } = command;
    if (!this.onMap(point) || distance(origin, point, this.host.table().metersPerPixel) > bounded(spec.range, 6)) {
      return "Точка вне карты или дальности призыва.";
    }
    const sheet = this.host.sheet(owner);
    const cost = spends(bounded(placement.mp, 0));
    const points = getAbilityPoints(c, sheet);
    const hp = spends(formulaValue(placement.hpCost, effectVars(c, sheet)));
    if (cost > points || hp > c.hp) return `Не хватает HP или ${sheet.abilityPointType} для призыва.`;
    if ((c.cooldowns?.[ability.id] ?? 0) > turn || (placement.uses && (c.uses?.[ability.id] ?? 0) >= placement.uses)) {
      return "Призыв на перезарядке или без зарядов.";
    }
    const existing = spec.kind === "familiar"
      ? this.state.units.find((entry) => entry.ownerId === c.id && entry.kind === "familiar")
      : undefined;
    if (existing?.token.id !== command.replaceId) return "Подтверди замену текущего фамильяра.";
    const rawSkills = spec.kind === "object" ? [spec.skill] : spec.skills;
    if (!Array.isArray(rawSkills) || rawSkills.length > 3 || rawSkills.some((skill) =>
      !skill || typeof skill.id !== "string" || typeof skill.name !== "string") ||
      new Set(rawSkills.map((skill) => skill.id)).size !== rawSkills.length) return "Проверь список навыков призыва.";
    const skills = rawSkills.map((raw) => {
      const skill = normalizeAction(raw);
      return {
        ...skill, name: skill.name.trim().slice(0, 80) || "Навык", mp: spends(bounded(skill.mp, 0)),
        shape: spec.kind === "object" || skill.shape === "circle" ? "circle" as const : "single" as const,
        effects: skill.effects.filter((effect) => effect.kind !== "exchange"),
      };
    });
    const name = (typeof spec.name === "string" ? spec.name.trim().slice(0, 80) : "") ||
      (spec.kind === "object" ? "Объект" : "Фамильяр");
    const body = createCharacter(rules, name);
    body.turn = turn;
    const maxHp = body.hp = Math.trunc(bounded(spec.hp, 10, 1));
    const maxMp = body.mp = spec.kind === "familiar" ? spends(bounded(spec.mp, 0)) : 0;
    const duration = Math.trunc(bounded(spec.duration, spec.kind === "object" ? 3 : 0, spec.kind === "object" ? 1 : 0));
    const interval = spec.kind === "object" ? Math.trunc(bounded(spec.interval, 1, 1)) : 0;
    if (spec.kind === "object" && interval > duration) return "Интервал объекта должен укладываться в срок жизни.";
    if (existing) this.remove(existing);
    const summonAppearance = cleanAppearance(spec.appearance);
    const token: Token = {
      id: randomUUID(), x: point.x, y: point.y, name, size: spec.kind === "object" ? 1.5 : 2,
      color: summonAppearance?.color ?? SUMMON_TOKEN_COLORS[spec.kind], ownerPlayerId: owner.playerId,
      summonAppearance,
      speed: spec.kind === "familiar" ? bounded(spec.speed, 6) : 0,
    };
    this.state.units.push({
      token, ownerId: c.id, kind: spec.kind, born: turn, expires: duration ? turn + duration : null,
      interval, skills, maxHp, maxMp, ac: Math.trunc(bounded(spec.ac, 10, 0, 100)), body,
    });
    const next = {
      ...c, hp: c.hp - hp,
      cooldowns: placement.cooldown ? { ...c.cooldowns, [ability.id]: turn + placement.cooldown } : c.cooldowns,
      uses: placement.uses ? { ...c.uses, [ability.id]: (c.uses?.[ability.id] ?? 0) + 1 } : c.uses,
    };
    if (cost > 0) setAbilityPoints(next, sheet, points - cost);
    this.host.save(owner, next);
    this.note(c.name, `На столе появляется «${name}».`);
  }

  private remove(unit: Summon) {
    this.state.units = this.state.units.filter((entry) => entry !== unit);
    this.state.checks = this.state.checks.filter((check) => check.targetId !== unit.token.id);
  }

  private sheet(unit: Summon): ComputedSheet {
    const sheet = computeSheet(unit.body, rules);
    return { ...sheet, maxHp: unit.maxHp, maxMp: unit.maxMp, armorClass: unit.ac + (sheet.mods.ac ?? 0) };
  }

  private useSkill(unit: Summon, command: Extract<SummonCommand, { kind: "skill" }>): string | undefined {
    const skill = unit.skills.find((entry) => entry.id === command.skillId);
    const turn = unit.body.turn ?? unit.born;
    if (unit.kind !== "familiar" || !skill) return "Навык фамильяра недоступен.";
    if (command.turn !== turn || unit.acted === turn) return "Фамильяр уже действовал или ход сменился.";
    if ((unit.body.cooldowns?.[skill.id] ?? 0) > turn || (skill.uses && (unit.body.uses?.[skill.id] ?? 0) >= skill.uses)) {
      return "Навык на перезарядке или без зарядов.";
    }
    const hp = spends(formulaValue(skill.hpCost, effectVars(unit.body, this.sheet(unit))));
    if (skill.mp > unit.body.mp || hp > unit.body.hp) return "У фамильяра мало HP или маны.";
    const targets = this.targets(unit, skill);
    const chosen = skill.shape === "circle" ? targets : targets.filter((target) => target.id === command.targetId);
    if (skill.shape === "single" && needsTarget(skill) && !chosen.length) return "Выбери цель в пределах дальности.";
    unit.acted = turn;
    unit.body.mp -= skill.mp;
    unit.body.hp -= hp;
    if (skill.cooldown) (unit.body.cooldowns ??= {})[skill.id] = turn + skill.cooldown;
    if (skill.uses) (unit.body.uses ??= {})[skill.id] = (unit.body.uses?.[skill.id] ?? 0) + 1;
    this.activate(unit, skill, chosen);
  }

  private targets(unit: Summon, skill: SummonSkill): Token[] {
    const table = this.host.table();
    const seen = new Set<string>();
    return [...table.tokens, ...this.state.units.map((entry) => entry.token)].filter((token) => {
      const id = token.characterId ?? token.id;
      if (token.id === unit.token.id || token.hidden || seen.has(id) ||
          distance(unit.token, token, table.metersPerPixel) > skillRadius(skill)) return false;
      seen.add(id);
      return true;
    });
  }

  private activate(unit: Summon, skill: SummonSkill, targets: Token[]) {
    const sheet = this.sheet(unit);
    const vars = effectVars(unit.body, sheet);
    const source = `${unit.token.name} · ${skill.name}`;
    const effects = skill.effects.map((effect) => ({
      ...effect, bonus: String(formulaValue(effect.bonus, vars)),
    }));
    const check = hasCheck(skill);
    const select = (to: Effect["to"], when: Effect["when"]) => effects.filter((effect) => effect.to === to && effect.when === when);
    const unconditional = (to: Effect["to"]) => check ? select(to, "always") : [...select(to, "always"), ...select(to, "success")];
    const notation = effectNotation({ dice: skill.dice, bonus: skill.damageBonus }, vars);
    let damage = 0;
    if (skill.damage !== "none" && notation && isValidDice(notation)) {
      damage = Math.max(0, this.throwDice(source, "Урон", notation, skill.damage === "max") + (sheet.mods.damage ?? 0));
      if (skill.damage === "half") damage = Math.floor(damage / 2);
    }
    const details: string[] = [];
    if (skill.attack) details.push(`атака ${this.throwDice(source, "Атака", withModifier(rules.checkDie, skill.attackMod + (sheet.mods.attack ?? 0)))}`);
    if (skill.save) details.push(`спасбросок ${rules.attributes.find((attr) => attr.id === skill.save)?.name ?? skill.save}, СЛ ${formulaValue(skill.saveDc, vars)}`);
    if (skill.contest) details.push(`состязание ${rules.skills.find((entry) => entry.id === skill.contest)?.name ?? skill.contest} ${this.throwDice(source, "Состязание", withModifier(rules.checkDie, sheet.skillById[skill.contest]?.bonus ?? 0))}`);
    this.note(source, targets.length ? `Цели: ${targets.map((target) => target.name).join(", ")}` :
      needsTarget(skill) ? "Целей в области нет." : "Навык использован.");
    this.apply(unit.token.id, source, 0, unconditional("self"));
    if (skill.split && targets.length) damage = Math.floor(damage / targets.length);
    const selfSuccess = select("self", "success");
    const selfFailure = select("self", "failure");
    const self = check && (selfSuccess.length || selfFailure.length)
      ? { group: randomUUID(), id: unit.token.id, success: selfSuccess, failure: selfFailure }
      : undefined;
    for (const target of targets) {
      this.apply(target.id, source, check ? 0 : damage, unconditional("target"));
      if (!check) continue;
      this.state.checks.push({
        id: randomUUID(), playerId: unit.token.ownerPlayerId!, ownerId: unit.ownerId, targetId: target.id,
        skill: source, target: target.name, source, detail: [...details, ...(damage ? [`урон ${damage}`] : [])].join(" · "), damage,
        success: select("target", "success"), failure: select("target", "failure"), self,
      });
    }
  }

  private apply(id: string, source: string, damage: number, effects: Effect[]) {
    if (!damage && !effects.length) return;
    const unit = this.state.units.find((entry) => entry.token.id === id);
    const token = unit?.token ?? this.host.table().tokens.find((entry) => entry.id === id);
    if (!token) return;
    const target = token.characterId ? this.host.get(token.characterId) : undefined;
    const body = unit?.body ?? (target && structuredClone(target.character));
    if (damage) this.note(source, `${token.name}: ${damage} урона`);
    if (!body) {
      if (effects.length) this.note(source, `${token.name}: ${effects.map((effect) => effect.text || effect.key || effect.kind).join(", ")}`);
      return;
    }
    const host = this.effectHost(token.name, unit, target);
    if (damage > 0) applyDamage(body, host.sheet(body), damage);
    scheduleEffects(body, effects.map((effect) => ({ ...effect, to: "self" })), source);
    runEffects(body, rules, host);
    if (target) this.host.save(target, body);
    if (unit && !body.hp) this.remove(unit);
  }

  private effectHost(who: string, unit?: Summon, target?: StoredCharacter) {
    return {
      roll: (label: string, notation: string) => this.throwDice(who, label, notation),
      note: (label: string) => this.note(who, label),
      sheet: (body: Character) => unit ? this.sheet(unit) : target ? this.host.sheet({ ...target, character: body }) : computeSheet(body, rules),
    };
  }

  private throwDice(who: string, label: string, notation: string, max = false) {
    if (!isValidDice(notation)) return 0;
    const result = max ? rollMax(notation) : roll(notation);
    const { total, breakdown, natural } = result;
    this.host.log({ id: randomUUID(), at: Date.now(), who, label, notation, total, breakdown, natural });
    return result.total;
  }

  private note(who: string, label: string) {
    this.host.log({ id: randomUUID(), at: Date.now(), who, label, notation: "", total: 0, breakdown: "", note: true });
  }
}
