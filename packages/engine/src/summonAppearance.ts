import type { PortraitCrop } from "./character.ts";

export const SUMMON_FRAMES = {
  none: { label: "Без рамки", mask: "" },
  circle: { label: "Без рамки · круг", mask: "plain_ring_mask" },
  plain_ring_1: { label: "Тонкое кольцо", mask: "plain_ring_mask" },
  plain_ring_2: { label: "Толстое кольцо", mask: "plain_ring_mask" },
  plain_ring_3: { label: "Ультратонкое кольцо", mask: "plain_ring_mask" },
  plain_square_1: { label: "Тонкий квадрат", mask: "plain_square_mask" },
  plain_square_2: { label: "Толстый квадрат", mask: "plain_square_mask" },
  fifthed_border_medium: { label: "Классическая 5e", mask: "fifthed_border_mask" },
  fifthed_border_medium_greyscale: { label: "Классическая 5e · серая", mask: "fifthed_border_mask" },
  plain_hexagon_1: { label: "Шестиугольник", mask: "plain_hexagon_mask" },
  plain_octagon_1: { label: "Восьмиугольник", mask: "plain_octagon_mask" },
  "10_sided_ring_1": { label: "Десятиугольник", mask: "10_sided_ring_mask" },
  "12_sided_ring_1": { label: "Двенадцатиугольник", mask: "12_sided_ring_mask" },
  double_ring_1: { label: "Двойное кольцо", mask: "plain_ring_mask" },
  spike_ring_1: { label: "Кольцо с шипами", mask: "plain_ring_mask" },
  spike_ring_2: { label: "Кольцо с острыми шипами", mask: "plain_ring_mask" },
  abstract_ring_1: { label: "Орнамент 1", mask: "plain_ring_mask" },
  abstract_ring_1_flat: { label: "Орнамент 1 · плоский", mask: "plain_ring_mask" },
  abstract_ring_2: { label: "Орнамент 2", mask: "plain_ring_mask" },
  abstract_ring_2_flat: { label: "Орнамент 2 · плоский", mask: "plain_ring_mask" },
  abstract_ring_3: { label: "Орнамент 3", mask: "plain_ring_mask" },
  abstract_ring_3_flat: { label: "Орнамент 3 · плоский", mask: "plain_ring_mask" },
  abstract_double_ring_1: { label: "Двойной орнамент", mask: "plain_ring_mask" },
  abstract_double_ring_1_flat: { label: "Двойной орнамент · плоский", mask: "plain_ring_mask" },
  abstract_octagon_1: { label: "Резной восьмиугольник", mask: "plain_octagon_mask" },
  abstract_octagon_1_flat: { label: "Резной восьмиугольник · плоский", mask: "plain_octagon_mask" },
  abstract_triangle_1: { label: "Резной треугольник", mask: "abstract_triangle_mask" },
  cloud_ring_1: { label: "Облачное кольцо", mask: "cloud_ring_1_mask" },
  wavey_ring_1: { label: "Волнистое кольцо", mask: "wavey_ring_1_mask" },
  plain_ring_1_with_arrow_1: { label: "Кольцо со стрелкой", mask: "plain_ring_mask" },
} as const;

export type SummonFrameId = keyof typeof SUMMON_FRAMES;

export interface SummonAppearance {
  frame: SummonFrameId;
  avatar?: string;
  portraitCrop?: PortraitCrop;
  color?: string;
}

export const SUMMON_TOKEN_COLORS = { object: "#ad7b39", familiar: "#427f76", pet: "#8a5a9e" } as const;

export function isSummonFrame(id: unknown): id is SummonFrameId {
  return typeof id === "string" && Object.hasOwn(SUMMON_FRAMES, id);
}

export function cleanSummonAppearance(appearance: Partial<SummonAppearance> | undefined): SummonAppearance | undefined {
  if (!appearance || !isSummonFrame(appearance.frame)) return;
  const { frame, color, portraitCrop } = appearance;
  const avatar = typeof appearance.avatar === "string" && appearance.avatar.length <= 400_000 &&
    /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(appearance.avatar)
    ? appearance.avatar : undefined;
  const bound = (value: unknown, fallback: number, min: number, max: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const aspect = bound(portraitCrop?.aspect, 1, 1 / 512, 512);
  const zoom = bound(portraitCrop?.zoom, 1, 1, 4);
  const maxX = (zoom * Math.max(1, aspect) - 1) / 2;
  const maxY = (zoom * Math.max(1, 1 / aspect) - 1) / 2;
  return {
    frame, avatar, color: typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined,
    portraitCrop: avatar && portraitCrop ? {
      aspect, zoom, x: bound(portraitCrop.x, 0, -maxX, maxX), y: bound(portraitCrop.y, 0, -maxY, maxY),
    } : undefined,
  };
}
