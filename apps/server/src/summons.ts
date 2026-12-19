import { randomUUID } from "node:crypto";
import {
  applyDamage, classAbilities, clearConcentrationEffects, computeSheet, createCharacter, defaultRuleset as rules, effectNotation, effectVars, formulaValue, getClassPoints, setClassPoints,
  cleanSummonAppearance, formatMeters, hasCheck, isValidDice, nextTurn, normalizeAction, PET_RANGE, roll, rollMax, runEffects, runImmediateEffects, scheduleEffects, skillAuto,
  SKILL_TRIGGERS, SUMMON_TOKEN_COLORS, tokenDistance, tokenSide, withModifier,
  type Character, type ComputedSheet, type DamagePart, type DamageType, type Effect, type Point, type RollLogEntry, type SkillAuto, type SkillTrigger,
  type StoredCharacter, type SummonAppearance, type SummonCheck, type SummonCommand, type SummonSkill, type SummonTemplate, type TableState, type TargetSide,
  type Token, type TokenSide,
} from "@dnd/engine";

interface Actor {
  gm: boolean;
  playerId?: string;
}

interface Summon {
  token: Token;
  ownerId: string;
  kind: "object" | "familiar" | "pet";
  /** id питомца в анкете владельца */
  petId?: string;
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
  /** накопленный урон, лечение или путь для навыков с условием: ключ — id навыка */
  counters?: Record<string, number>;
}

interface Pending extends SummonCheck {
  playerId: string;
  ownerId: string;
  targetId: string;
  damage: number;
  damageType?: DamageType;
  success: Effect[];
  failure: Effect[];
  source: string;
  self?: { group: string; id: string; success: Effect[]; failure: Effect[] };
}

/** Что ставится на стол: общее для способностей призыва и питомцев. */
interface PlaceSpec {
  kind: Summon["kind"];
  name: string;
  hp: number;
  ac: number;
  mp: number;
  speed: number;
  range: number;
  duration: number;
  interval: number;
  appearance?: SummonAppearance;
  skills: SummonSkill[];
}

interface PlacePlan {
  spec: PlaceSpec;
  petId?: string;
  /** почему призыв сейчас нельзя сделать (цена, перезарядка) */
  blocked?: string;
  /** списать цену с владельца после успешного призыва */
  pay?: () => void;
}

export interface SummonBattleState {
  units: Summon[];
  checks: Pending[];
}

interface Host {
  inCombat?:()=>boolean;
  moved?:(id:string,meters:number)=>void;
  table: () => TableState;
  get: (id: string) => StoredCharacter | undefined;
  sheet: (entry: StoredCharacter) => ComputedSheet;
  save: (entry: StoredCharacter, character: Character) => void;
  log: (entry: RollLogEntry) => void;
  libraryStatus?: typeof rules.libraryStatus;
}

const bounded = (value: unknown, fallback: number, min = 0, max = 1000) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const distance = (a: Point, b: Point, scale: number) => Math.hypot(a.x - b.x, a.y - b.y) * scale;
const spends = (value: number) => Math.max(0, Math.trunc(value));
const skillRadius = (skill: SummonSkill) => bounded(skill.radius, 0) || 1.5;
const needsTarget = (skill: SummonSkill) =>
  hasCheck(skill) || skill.damage !== "none" || skill.effects.some((effect) => effect.to === "target");
/** Чей токен владельца: у героя он привязан к анкете, у NPC сам служит владельцем. */
const ownedBy = (token: Token, ownerId: string) => token.characterId === ownerId || (!!token.enemy && `npc-${token.id}` === ownerId);
const isTokenColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

export class SummonBattle {
  /** идёт ли сейчас отслеживание HP (вложенные вызовы не начинают новое) */
  private watching = false;
  /** HP, потраченные призывами как цена навыка: это не урон для условий */
  private spent = new Map<Summon, number>();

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
          skills: this.controls(unit, actor) && unit.kind !== "object"
            ? unit.skills.filter((skill) => !skillAuto(skill).trigger).map((skill) => {
              const { moveTo } = skillAuto(skill);
              return {
                id: skill.id, name: skill.name, mp: skill.mp, shape: skill.shape, moveTo,
                radius: skillRadius(skill), needsTarget: skill.shape === "single" && !moveTo && needsTarget(skill),
              };
            })
            : undefined,
          passive: this.controls(unit, actor)
            ? unit.skills.flatMap((skill) => {
              const auto = skillAuto(skill);
              return auto.trigger ? [`${skill.name}: ${SKILL_TRIGGERS[auto.trigger]} (каждые ${auto.triggerAmount}${auto.trigger === "moved" ? " м" : " HP"})`] : [];
            })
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
    return this.watch(() => this.run(actor, command));
  }

  private run(actor: Actor, command: SummonCommand): string | undefined {
    switch (command.kind) {
      case "place":
        return this.place(actor, command);
      case "resolve": {
        const check = this.state.checks.find((entry) => entry.id === command.id);
        if (!check || (!actor.gm && check.playerId !== actor.playerId)) return "Проверка уже закрыта или недоступна.";
        if (typeof command.success !== "boolean") return "Укажи исход проверки.";
        this.state.checks = this.state.checks.filter((entry) => entry !== check);
        this.apply(check.targetId, check.source, command.success ? check.damage : 0, command.success ? check.success : check.failure, check.damageType);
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
    return this.watch(() => this.walk(actor, id, point));
  }

  private walk(actor: Actor, id: string, point: Point): boolean | undefined {
    const unit = this.state.units.find((entry) => entry.token.id === id);
    if (!unit) return;
    if (!this.controls(unit, actor) || !this.onMap(point)) return false;
    if (unit.kind === "object") {
      if (!actor.gm) return false;
      Object.assign(unit.token, point);
      return true;
    }
    const step = distance(unit.token, point, this.host.table().metersPerPixel);
    const moved = (unit.moved ?? 0) + step;
    if (!actor.gm && !this.host.inCombat?.() && moved > (unit.token.speed ?? 0) + 0.001) return false;
    Object.assign(unit.token, point);
    unit.moved = moved;
    this.host.moved?.(unit.token.id,step);
    this.react(unit, "moved", step);
    return true;
  }

  onTurn(ownerId: string, turn: number): boolean {
    return this.watch(() => this.turn(ownerId, turn));
  }

  private turn(ownerId: string, turn: number): boolean {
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
        const skill = unit.skills[0];
        const auto = skillAuto(skill);
        this.activate(unit, skill, auto.trigger ? this.pickTargets(unit, skill, auto, true)
          // Устройства врагов своих не задевают.
          : this.targets(unit, skill).filter((token) => !ownerId.startsWith("npc-") || this.fits(unit, token, auto.targetSide)));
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

  private place(actor: Actor, command: Extract<SummonCommand, { kind: "place" }>, provided?: PlacePlan): string | undefined {
    const owner = typeof command.characterId === "string" ? this.host.get(command.characterId) : undefined;
    if (!owner || (!actor.gm && owner.playerId !== actor.playerId)) return "Анкета владельца недоступна.";
    const c = owner.character;
    const turn = c.turn ?? 0;
    if (turn < 1) return "Начни бой в анкете владельца.";
    const plan = provided ?? (command.petId !== undefined ? this.petPlan(c, command.petId) : this.abilityPlan(owner, command.abilityId, turn));
    if (typeof plan === "string") return plan;
    const { spec } = plan;
    const origin = this.host.table().tokens.find((token) => ownedBy(token, c.id) && (actor.gm || !token.hidden));
    if (!origin) return "Поставь токен владельца на стол.";
    const { point } = command;
    if (!this.onMap(point) || distance(origin, point, this.host.table().metersPerPixel) > bounded(spec.range, 6)) {
      return "Точка вне карты или дальности призыва.";
    }
    if (plan.blocked) return plan.blocked;
    const existing = spec.kind === "familiar"
      ? this.state.units.find((entry) => entry.ownerId === c.id && entry.kind === "familiar")
      : spec.kind === "pet"
        ? this.state.units.find((entry) => entry.ownerId === c.id && entry.kind === "pet")
        : undefined;
    if (existing?.token.id !== command.replaceId) {
      return spec.kind === "pet" ? "Подтверди замену питомца на столе." : "Подтверди замену текущего фамильяра.";
    }
    const rawSkills = spec.skills;
    if (!Array.isArray(rawSkills) || rawSkills.length > 3 || rawSkills.some((skill) =>
      !skill || typeof skill.id !== "string" || typeof skill.name !== "string") ||
      new Set(rawSkills.map((skill) => skill.id)).size !== rawSkills.length) return "Проверь список навыков призыва.";
    const skills = rawSkills.map((raw) => {
      const skill = normalizeAction(raw);
      const auto = skillAuto(raw);
      return {
        ...skill, ...auto, moveTo: spec.kind === "object" ? "" as const : auto.moveTo,
        name: skill.name.trim().slice(0, 80) || "Навык", mp: spends(bounded(skill.mp, 0)),
        shape: spec.kind === "object" || skill.shape === "circle" ? "circle" as const : "single" as const,
        effects: skill.effects.filter((effect) => effect.kind !== "exchange"),
      };
    });
    const name = (typeof spec.name === "string" ? spec.name.trim().slice(0, 80) : "") ||
      (spec.kind === "object" ? "Объект" : spec.kind === "pet" ? "Питомец" : "Фамильяр");
    const body = createCharacter(rules, name);
    body.turn = turn;
    const maxHp = body.hp = Math.trunc(bounded(spec.hp, 10, 1));
    const maxMp = body.mp = spec.kind === "object" ? 0 : spends(bounded(spec.mp, 0));
    const duration = Math.trunc(bounded(spec.duration, spec.kind === "object" ? 3 : 0, spec.kind === "object" ? 1 : 0));
    const interval = spec.kind === "object" ? Math.trunc(bounded(spec.interval, 1, 1)) : 0;
    if (spec.kind === "object" && interval > duration) return "Интервал объекта должен укладываться в срок жизни.";
    if (existing) this.remove(existing);
    const summonAppearance = cleanSummonAppearance(spec.appearance);
    const token: Token = {
      id: randomUUID(), x: point.x, y: point.y, name, size: spec.kind === "object" ? 1.5 : 2,
      color: summonAppearance?.color ?? SUMMON_TOKEN_COLORS[spec.kind], ownerPlayerId: owner.playerId,
      summonAppearance,
      speed: spec.kind === "object" ? 0 : bounded(spec.speed, 6),
    };
    this.state.units.push({
      token, ownerId: c.id, kind: spec.kind, petId: plan.petId, born: turn, expires: duration ? turn + duration : null,
      interval, skills, maxHp, maxMp, ac: Math.trunc(bounded(spec.ac, 10, 0, 100)), body,
    });
    plan.pay?.();
    this.note(c.name, `На столе появляется «${name}».`);
  }

  summonRats(actor: Actor, characterId: string, origin: Token): string | undefined {
    const table = this.host.table();
    const step = 1.5 / table.metersPerPixel;
    const point = [{ x: origin.x + step, y: origin.y }, { x: origin.x - step, y: origin.y }, origin]
      .find((candidate) => this.onMap(candidate)) ?? origin;
    const skill = normalizeAction({
      id: "magic-rats-bite", name: "Укус стаи", mp: 0, shape: "circle", radius: 1.5,
      attack: false, damage: "normal", dice: "1d6", targetSide: "hostile",
    } as const);
    return this.place(actor, { kind: "place", requestId: "", characterId, point }, {
      spec: { kind: "object", name: "Стая крыс", hp: 8, ac: 11, mp: 0, speed: 0, range: 3, duration: 3, interval: 1, skills: [skill] },
    });
  }

  prepareScrollSummon(actor: Actor, characterId: string, origin: Token, raw: SummonTemplate): (() => void) | string {
    if (raw.kind === "familiar" && this.state.units.some((entry) => entry.ownerId === characterId && entry.kind === "familiar")) {
      return "Сначала убери текущего фамильяра";
    }
    const spec: PlaceSpec = raw.kind === "object"
      ? { ...raw, speed: 0, mp: 0, skills: [raw.skill] }
      : { ...raw, interval: 0 };
    const distance = Math.min(1.5, Math.max(0, spec.range)) / this.host.table().metersPerPixel;
    const point = [{ x: origin.x + distance, y: origin.y }, { x: origin.x - distance, y: origin.y }, origin]
      .find((candidate) => this.onMap(candidate));
    if (!point) return "Рядом с владельцем нет доступного места";
    return () => {
      const failure = this.place(actor, { kind: "place", requestId: "", characterId, point }, { spec });
      if (failure) throw new Error(failure);
    };
  }

  magicBody(tokenId: string): { body: Character; sheet: ComputedSheet } | undefined {
    const unit = this.state.units.find((entry) => entry.token.id === tokenId);
    return unit && { body: unit.body, sheet: this.sheet(unit) };
  }

  applyWeaponDamage(tokenId: string, parts: readonly DamagePart[]): void {
    const unit = this.state.units.find((entry) => entry.token.id === tokenId);
    if (!unit) return;
    applyDamage(unit.body, this.sheet(unit), parts);
    if (!unit.body.hp) this.remove(unit);
  }

  applyItemMagic(tokenId: string, effects: Effect[], source: string, scheduled = false): void {
    const unit = this.state.units.find((entry) => entry.token.id === tokenId);
    if (!unit) return;
    const host = this.effectHost(unit.token.name, unit);
    if (scheduled) {
      scheduleEffects(unit.body, effects, source);
      runEffects(unit.body, rules, host);
    } else runImmediateEffects(unit.body, rules, effects, source, host);
    if (!unit.body.hp) this.remove(unit);
  }

  clearConcentration(group: string) {
    for (const unit of this.state.units) clearConcentrationEffects(unit.body, group);
  }

  shiftItemTarget(tokenId: string, point: Point): void {
    const unit = this.state.units.find((entry) => entry.token.id === tokenId);
    if (unit && this.onMap(point)) Object.assign(unit.token, point);
  }

  /** Питомец из дома: призыв без цены и перезарядки, живёт до конца боя. */
  private petPlan(c: Character, petId: unknown): PlacePlan | string {
    const pet = typeof petId === "string" && Array.isArray(c.pets) ? c.pets.find((entry) => entry?.id === petId) : undefined;
    if (!pet || !pet.skill) return "Питомец не найден.";
    return {
      petId: pet.id,
      spec: {
        kind: "pet", name: pet.name, hp: pet.hp, ac: pet.ac, mp: pet.mp, speed: pet.speed, range: PET_RANGE,
        duration: 0, interval: 0, appearance: pet.appearance, skills: [pet.skill],
      },
    };
  }

  /** Призыв способностью: проверка и списание цены, перезарядки и зарядов. */
  private abilityPlan(owner: StoredCharacter, abilityId: unknown, turn: number): PlacePlan | string {
    const c = owner.character;
    const classId = typeof abilityId === "string" ? /^class:([^:]+):/.exec(abilityId)?.[1] : undefined;
    const ability = classId ? classAbilities(c, classId).find((entry) => entry.id === abilityId)
      : (Array.isArray(c.abilities) ? c.abilities.find((entry) => entry?.id === abilityId) : undefined);
    const raw = ability?.summon;
    if (!ability || (raw?.kind !== "object" && raw?.kind !== "familiar")) return "Способность призыва не найдена.";
    const placement = normalizeAction(ability);
    const sheet = this.host.sheet(owner);
    const cost = spends(bounded(placement.mp, 0));
    const pointType = ability.resourceType ?? sheet.abilityPointType;
    const points = getClassPoints(c, sheet, pointType);
    const hp = spends(formulaValue(placement.hpCost, effectVars(c, sheet)));
    const blocked = cost > points || hp > c.hp ? `Не хватает HP или ${pointType} для призыва.`
      : (c.cooldowns?.[ability.id] ?? 0) > turn || (placement.uses && (c.uses?.[ability.id] ?? 0) >= placement.uses)
        ? "Призыв на перезарядке или без зарядов." : undefined;
    const spec: PlaceSpec = raw.kind === "object"
      ? { ...raw, mp: 0, speed: 0, skills: [raw.skill] }
      : { ...raw, interval: 0 };
    return {
      spec, blocked,
      pay: () => {
        const next = {
          ...c, hp: c.hp - hp,
          cooldowns: placement.cooldown ? { ...c.cooldowns, [ability.id]: turn + placement.cooldown } : c.cooldowns,
          uses: placement.uses ? { ...c.uses, [ability.id]: (c.uses?.[ability.id] ?? 0) + 1 } : c.uses,
        };
        if (cost > 0) setClassPoints(next, sheet, pointType, points - cost);
        this.host.save(owner, next);
      },
    };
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
    if (unit.kind === "object" || !skill) return "Навык призыва недоступен.";
    const auto = skillAuto(skill);
    if (auto.trigger) return "Этот навык срабатывает сам по условию.";
    if (command.turn !== turn || unit.acted === turn) return `${unit.token.name} уже действовал или ход сменился.`;
    if ((unit.body.cooldowns?.[skill.id] ?? 0) > turn || (skill.uses && (unit.body.uses?.[skill.id] ?? 0) >= skill.uses)) {
      return "Навык на перезарядке или без зарядов.";
    }
    const hp = spends(formulaValue(skill.hpCost, effectVars(unit.body, this.sheet(unit))));
    if (skill.mp > unit.body.mp || hp > unit.body.hp) return `У «${unit.token.name}» мало HP или маны.`;
    if (!auto.moveTo && skill.shape === "single" && needsTarget(skill) &&
        !this.targets(unit, skill).some((target) => target.id === command.targetId)) return "Выбери цель в пределах дальности.";
    const chosen = this.pickTargets(unit, skill, auto, false, command.targetId);
    unit.acted = turn;
    if (skill.shape === "single" && needsTarget(skill) && !chosen.length) {
      this.note(`${unit.token.name} · ${skill.name}`, "Цель не в пределах досягаемости.");
      return;
    }
    this.pay(unit, skill, hp, turn);
    this.activate(unit, skill, chosen);
  }

  private pay(unit: Summon, skill: SummonSkill, hp: number, turn: number) {
    unit.body.mp -= skill.mp;
    unit.body.hp -= hp;
    if (hp) this.spent.set(unit, (this.spent.get(unit) ?? 0) + hp);
    if (skill.cooldown) (unit.body.cooldowns ??= {})[skill.id] = turn + skill.cooldown;
    if (skill.uses) (unit.body.uses ??= {})[skill.id] = (unit.body.uses?.[skill.id] ?? 0) + 1;
  }

  /** Выполнить действие и дать сработать навыкам с условием «урон» и «лечение» (цепочки — до 5 волн). */
  private watch<T>(run: () => T): T {
    if (this.watching) return run();
    this.watching = true;
    this.spent.clear();
    try {
      let before = this.hpMap();
      const result = run();
      for (let wave = 0; wave < 5; wave++) {
        const after = this.hpMap();
        const changes = [...after].flatMap(([unit, hp]) => {
          const delta = hp - (before.get(unit) ?? hp) + (this.spent.get(unit) ?? 0);
          return delta ? [[unit, delta] as const] : [];
        });
        this.spent.clear();
        if (!changes.length) break;
        before = after;
        for (const [unit, delta] of changes) {
          if (this.state.units.includes(unit)) this.react(unit, delta < 0 ? "damaged" : "healed", Math.abs(delta));
        }
      }
      return result;
    } finally {
      this.watching = false;
      this.spent.clear();
    }
  }

  private hpMap() {
    return new Map(this.state.units.map((unit) => [unit, unit.body.hp]));
  }

  /** Накопить урон, лечение или путь; навык срабатывает каждые N единиц (раз за событие). */
  private react(unit: Summon, trigger: Exclude<SkillTrigger, "">, amount: number) {
    if (!(amount > 0)) return;
    for (const skill of unit.skills) {
      const auto = skillAuto(skill);
      if (auto.trigger !== trigger || !this.state.units.includes(unit)) continue;
      const counters = unit.counters ??= {};
      const total = (counters[skill.id] ?? 0) + amount;
      counters[skill.id] = total >= auto.triggerAmount ? total % auto.triggerAmount : total;
      if (total >= auto.triggerAmount) this.fire(unit, skill, auto);
    }
  }

  /** Срабатывание навыка по условию: без кнопки и без траты хода, но с ценой. */
  private fire(unit: Summon, skill: SummonSkill, auto: SkillAuto) {
    const turn = unit.body.turn ?? unit.born;
    const source = `${unit.token.name} · ${skill.name}`;
    if ((unit.body.cooldowns?.[skill.id] ?? 0) > turn || (skill.uses && (unit.body.uses?.[skill.id] ?? 0) >= skill.uses)) return;
    const hp = spends(formulaValue(skill.hpCost, effectVars(unit.body, this.sheet(unit))));
    if (skill.mp > unit.body.mp || hp > unit.body.hp) {
      this.note(source, "Условие выполнено, но не хватает HP или маны.");
      return;
    }
    this.note(source, `Срабатывает: ${SKILL_TRIGGERS[auto.trigger]}.`);
    const targets = this.pickTargets(unit, skill, auto, true);
    if (needsTarget(skill) && !targets.length) {
      this.note(source, "Подходящих целей в пределах досягаемости нет.");
      return;
    }
    this.pay(unit, skill, hp, turn);
    this.activate(unit, skill, targets);
  }

  /** Сторона токена; призыв — на стороне токена владельца (без токена — союзник). */
  private sideOf(token: Token): TokenSide {
    const unit = this.state.units.find((entry) => entry.token.id === token.id);
    if (!unit) return tokenSide(token);
    const owner = this.host.table().tokens.find((entry) => ownedBy(entry, unit.ownerId));
    return owner ? tokenSide(owner) : "ally";
  }

  private fits(unit: Summon, token: Token, side: TargetSide) {
    if (side === "any") return true;
    return (this.sideOf(token) === this.sideOf(unit.token)) === (side === "allied");
  }

  /**
   * Цели навыка. С перемещением призыв сначала идёт к ближайшей цели нужной стороны.
   * По условию (triggered) цель выбирается сама: ближайшая или дальняя нужной стороны; круг бьёт всех этой стороны.
   * Вручную без перемещения — цель, выбранная игроком.
   */
  private pickTargets(unit: Summon, skill: SummonSkill, auto: SkillAuto, triggered: boolean, chosenId?: string): Token[] {
    const goal = auto.moveTo && unit.kind !== "object" ? this.approach(unit, skill, auto.moveTo) : undefined;
    const inRange = this.targets(unit, skill);
    if (skill.shape === "circle") return triggered ? inRange.filter((token) => this.fits(unit, token, auto.targetSide)) : inRange;
    if (goal && inRange.includes(goal) && (!triggered || this.fits(unit, goal, auto.targetSide))) return [goal];
    if (triggered) {
      const mpp = this.host.table().metersPerPixel;
      const list = inRange.filter((token) => this.fits(unit, token, auto.targetSide))
        .sort((a, b) => tokenDistance(unit.token, a, mpp) - tokenDistance(unit.token, b, mpp));
      const one = auto.targetPick === "farthest" ? list.at(-1) : list[0];
      return one ? [one] : [];
    }
    if (auto.moveTo) return [];
    return inRange.filter((token) => token.id === chosenId);
  }

  /** Шаг к ближайшей цели стороны, пока она не окажется в радиусе навыка (в пределах оставшейся скорости). */
  private approach(unit: Summon, skill: SummonSkill, side: TargetSide): Token | undefined {
    const mpp = this.host.table().metersPerPixel;
    const goal = this.candidates(unit).filter((token) => this.fits(unit, token, side))
      .sort((a, b) => tokenDistance(unit.token, a, mpp) - tokenDistance(unit.token, b, mpp))[0];
    if (!goal) return;
    const far = distance(unit.token, goal, mpp);
    const left = Math.max(0, (unit.token.speed ?? 0) - (unit.moved ?? 0));
    const gap = skill.shape!=="circle" ? tokenDistance(unit.token,goal,mpp) : far;
    const step = Math.min(left, gap - skillRadius(skill) + 0.05, far);
    if (step > 0.001 && far > 0) {
      const k = step / far;
      const point = { x: unit.token.x + (goal.x - unit.token.x) * k, y: unit.token.y + (goal.y - unit.token.y) * k };
      if (this.onMap(point)) {
        Object.assign(unit.token, point);
        unit.moved = (unit.moved ?? 0) + step;
        this.host.moved?.(unit.token.id,step);
        this.note(unit.token.name, `Идёт к «${goal.name}»: ${formatMeters(step)}.`);
      }
    }
    return goal;
  }

  /** Все видимые токены, кроме самого призыва, по одному на анкету. */
  private candidates(unit: Summon): Token[] {
    const table = this.host.table();
    const seen = new Set<string>();
    return [...table.tokens, ...this.state.units.map((entry) => entry.token)].filter((token) => {
      const id = token.characterId ?? token.id;
      if (token.id === unit.token.id || token.hidden || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  private targets(unit: Summon, skill: SummonSkill): Token[] {
    const mpp = this.host.table().metersPerPixel;
    return this.candidates(unit).filter((token) => (skill.shape!=="circle" ? tokenDistance(unit.token,token,mpp) : distance(unit.token,token,mpp)) <= skillRadius(skill)+1e-7);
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
      this.apply(target.id, source, check ? 0 : damage, unconditional("target"), skill.damageType);
      if (!check) continue;
      this.state.checks.push({
        id: randomUUID(), playerId: unit.token.ownerPlayerId!, ownerId: unit.ownerId, targetId: target.id,
        skill: source, target: target.name, source, detail: [...details, ...(damage ? [`урон ${damage}`] : [])].join(" · "), damage,
        success: select("target", "success"), failure: select("target", "failure"), damageType: skill.damageType, self,
      });
    }
  }

  private apply(id: string, source: string, damage: number, effects: Effect[], damageType?: DamageType) {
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
    if (damage > 0) applyDamage(body, host.sheet(body), damage, damageType);
    scheduleEffects(body, effects.map((effect) => ({ ...effect, to: "self" })), source);
    runEffects(body, rules, host);
    if (target) this.host.save(target, body);
    if (unit && !body.hp) this.remove(unit);
  }

  private effectHost(who: string, unit?: Summon, target?: StoredCharacter) {
    return {
      libraryStatus: this.host.libraryStatus,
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
