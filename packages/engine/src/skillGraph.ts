import type { Effect } from "./effects.ts";
import type { SummonTemplate } from "./actions.ts";

export interface SkillFeature {
  id: string;
  name: string;
  text: string;
  depth?: number;
  mods?: Partial<Record<string, number>>;
  cost?: number;
  rp?: number;
  effects?: Partial<Effect>[];
  strikes?: number;
  contest?: string;
  summon?: SummonTemplate;
  unarmored?: boolean;
}

export interface SkillDirection {
  name: string;
  spine: string[];
  fork: string[];
  lead: string[];
  branches: string[];
}

export interface SkillBranch {
  id: string;
  name: string;
  features: SkillFeature[];
}

export interface SkillNode extends SkillFeature {
  x: number;
  y: number;
  from: string[];
  capstone?: boolean;
  group: string;
}

type Heading = { name: string; x: number; y: number; sector: boolean };

export function buildSkillGraph(root: string, features: SkillFeature[], routes: SkillDirection[], branches: SkillBranch[]) {
  const common = new Map(features.map((node) => [node.id, node]));
  const nodes: SkillNode[] = [];
  const headings: Heading[] = [];
  const at = (angle: number, radius: number, sideways = 0) => ({
    x: Math.round(Math.cos(angle) * radius - Math.sin(angle) * sideways),
    y: Math.round(Math.sin(angle) * radius + Math.cos(angle) * sideways),
  });
  const addCommon = (id: string, group: string, angle: number, radius: number, from: string, capstone = false) => {
    const feature = common.get(id);
    if (!feature) throw new Error("Missing route skill: " + id);
    nodes.push({ ...feature, ...at(angle, radius), from: [from], group, capstone });
  };

  routes.forEach((route, index) => {
    const spread = Math.PI * 2 / routes.length;
    const angle = -Math.PI / 2 + spread * index;
    const guideAngle = angle - spread * .5;
    const radii = [160, 330, 500];
    route.spine.forEach((id, step) => addCommon(id, route.name, angle, radii[step], route.spine[step - 1] ?? root));
    const gate = route.spine[2];
    headings.push({ name: route.name, ...at(angle - .13, 590), sector: true });

    route.fork.forEach((id, step) => addCommon(id, route.name, angle + (step ? .34 : .26),
      step ? 470 : 330, route.spine[step], true));
    route.lead.forEach((id, step) => addCommon(id, route.name, guideAngle, 490 + step * 158,
      route.lead[step - 1] ?? gate, step === route.lead.length - 1));

    for (const [arm, branchId] of route.branches.entries()) {
      const branch = branches.find((entry) => entry.id === branchId);
      if (!branch) throw new Error("Missing skill branch: " + branchId);
      const direction = route.branches.length === 1 ? angle : angle + (arm / (route.branches.length - 1) - .5) * spread * .78;
      const branchRadius = 1080 * Math.max(1, route.branches.length / 5);
      headings.push({ name: branch.name, ...at(direction, branchRadius - 90), sector: false });

      const bands = new Map<number, SkillFeature[]>();
      for (const feature of branch.features) {
        const depth = feature.depth ?? 0;
        const band = bands.get(depth) ?? [];
        band.push(feature);
        bands.set(depth, band);
      }
      const depths = [...bands.keys()].sort((a, b) => a - b);
      let distance = branchRadius;
      let previous = gate;
      for (const [index, depth] of depths.entries()) {
        const row = bands.get(depth)!;
        const anchor = row[0];
        row.forEach((feature, number) => {
          const column = number % 2;
          const point = at(direction, distance + Math.floor(number / 2) * 124, number === 0 && row.length === 1 ? 0 : column === 0 ? -67 : 67);
          nodes.push({
            ...feature, ...point, from: [number === 0 ? previous : anchor.id],
            capstone: index === depths.length - 1, group: branch.name,
          });
        });
        previous = anchor.id;
        distance += Math.ceil(row.length / 2) * 124 + 36;
      }
    }
  });

  // Side routes meet at the inner ring. A shortcut still costs the same number of purchases from the origin.
  for (const [index, route] of routes.entries()) {
    const neighbour = routes[(index + 1) % routes.length];
    const gate = nodes.find((node) => node.id === route.spine[1])!;
    const next = nodes.find((node) => node.id === neighbour.spine[1])!;
    gate.from.push(next.id);
    next.from.push(gate.id);
  }

  return { root, nodes, headings, byId: new Map(nodes.map((node) => [node.id, node])) };
}

export type SkillGraph = ReturnType<typeof buildSkillGraph>;

export function graphLearned(graph: SkillGraph, budget: number, saved: string[]): Set<string> {
  const learned = new Set<string>();
  if (budget <= 0) return learned;
  let size: number;
  do {
    size = learned.size;
    for (const id of saved) {
      if (learned.size >= budget) return learned;
      const node = graph.byId.get(id);
      if (node && isConnected(graph, node, learned)) learned.add(id);
    }
  } while (size !== learned.size);
  return learned;
}

export function isConnected(graph: SkillGraph, node: SkillNode, learned: ReadonlySet<string>): boolean {
  return node.from.some((parent) => parent === graph.root || learned.has(parent));
}

export function graphLock(graph: SkillGraph, budget: number, id: string, learned: ReadonlySet<string>, points = budget - learned.size): string | undefined {
  const node = graph.byId.get(id);
  if (!node || budget === 0) return "Навык недоступен";
  if (learned.has(id)) return "Уже изучено";
  if (!isConnected(graph, node, learned)) return "Продлите путь до этого узла";
  if (points <= 0) return "Нужно 1 очко навыков";
}

export function graphRoute(graph: SkillGraph, id: string, learned: ReadonlySet<string>): string[] {
  const next = new Map<string, string>();
  const pending = [id];
  const seen = new Set(pending);
  for (const nodeId of pending) {
    if (nodeId === graph.root || learned.has(nodeId)) {
      const route = [nodeId];
      for (let step = next.get(nodeId); step; step = next.get(step)) route.push(step);
      return route;
    }
    for (const parent of graph.byId.get(nodeId)?.from ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      next.set(parent, nodeId);
      pending.push(parent);
    }
  }
  return [];
}
