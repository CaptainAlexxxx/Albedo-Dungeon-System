import { findClassPreset, type PortraitCrop } from "@dnd/engine";
import { GameIcon } from "./GameIcon";
import "./character-token.css";

const base = import.meta.env.BASE_URL;

type ClassId = NonNullable<ReturnType<typeof findClassPreset>>["id"];

const FRAME_DIAMETERS: Record<ClassId, number> = {
  Artificer: 89, Barbarian: 87, Bard: 86, Cleric: 83, Druid: 88, Fighter: 84, Monk: 84,
  Paladin: 85, Ranger: 86, Rogue: 83, Sorcerer: 87, Warlock: 88, Wizard: 85,
};

export function findTokenClass(name: string) {
  const preset = findClassPreset(name);
  return preset && { ...preset, diameter: FRAME_DIAMETERS[preset.id] };
}

export function tokenFrameSrc(id: ClassId) {
  return `${base}token-frames/${id}.png`;
}

export const DEFAULT_CROP: PortraitCrop = { aspect: 1, zoom: 1, x: 0, y: 0 };

export function portraitSize({ aspect, zoom }: PortraitCrop) {
  return { width: zoom * Math.max(1, aspect), height: zoom * Math.max(1, 1 / aspect) };
}

export function CharacterToken({ className = "", avatar, portraitCrop }: {
  className?: string;
  avatar?: string;
  portraitCrop?: PortraitCrop;
}) {
  const frame = findTokenClass(className);
  const crop = avatar ? portraitCrop ?? DEFAULT_CROP : DEFAULT_CROP;
  const { width, height } = portraitSize(crop);

  return (
    <span className="character-token" aria-hidden="true">
      <span className="character-token-window" style={{ inset: `${(100 - (frame?.diameter ?? 100)) / 2}%` }}>
        {avatar ? <img
          className="character-token-portrait"
          src={avatar}
          style={{ width: `${width * 100}%`, height: `${height * 100}%`, left: `${50 + crop.x * 100}%`, top: `${50 + crop.y * 100}%` }}
          alt=""
          draggable={false}
        /> : <GameIcon className="character-token-empty" name="triton-head" />}
      </span>
      {frame && <img className="character-token-frame" src={tokenFrameSrc(frame.id)} alt="" draggable={false} />}
    </span>
  );
}
