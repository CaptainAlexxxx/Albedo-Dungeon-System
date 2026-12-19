import type { Point, Token, TableState } from "./protocol.ts";
import { itemTargetInRange as centerInRange, type MagicItemAction } from "./magicItemActions.ts";

type Disc = Point & { size: number };

/** Token size is the diameter in metres. Map points have no footprint. */
export function tokenDistance(a: Disc, b: Disc, mpp: number) {
  return Math.max(0, Math.hypot(b.x-a.x,b.y-a.y)*mpp - (a.size+b.size)/2);
}

/** Preserve visibility checks and point-based area geometry. */
export function itemTargetInRange(action: MagicItemAction, origin: Token | undefined, target: Token, table: TableState, gm: boolean) {
  if (!origin || action.range === undefined || (action.targets && action.targets !== "one"))
    return centerInRange(action, origin, target, table, gm);
  return tokenDistance(origin,target,table.metersPerPixel) <= action.range + 1e-7 &&
    centerInRange({...action,range:undefined},origin,target,table,gm);
}

/** Earliest contact along a straight movement segment, including tangency.
 * A move starting strictly inside the zone is intercepted immediately. */
export function reactionEntry(source: Disc, from: Point, to: Disc, range: number, mpp: number): number | undefined {
  const radius = (range + (source.size + to.size)/2)/mpp;
  const x = from.x-source.x, y = from.y-source.y;
  const dx = to.x-from.x, dy = to.y-from.y;
  const length2 = dx*dx+dy*dy;
  const dot = dx*x+dy*y;
  const gap = x*x+y*y-radius*radius;
  if (!length2) return;
  if (gap < -1e-7) return 0;
  if (dot >= 0) return;
  const disc = dot*dot-length2*gap;
  if (disc < -1e-7) return;
  const time = (-dot-Math.sqrt(Math.max(0,disc)))/length2;
  if (time <= 1+1e-9) return Math.max(0,Math.min(1,time));
}
