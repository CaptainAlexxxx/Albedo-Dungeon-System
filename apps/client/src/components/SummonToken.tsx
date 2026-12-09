import { isSummonFrame, SUMMON_FRAMES, type SummonAppearance, type SummonFrameId } from "@dnd/engine";
import { DEFAULT_CROP, portraitSize } from "./CharacterToken";

const base = import.meta.env.BASE_URL + "summon-frames/";

export function summonFrameSrc(frame: SummonFrameId): string | undefined {
  return frame === "none" || frame === "circle" ? undefined : `${base}${frame}.png`;
}

export function SummonToken({ appearance, name, color }: { appearance: SummonAppearance; name: string; color: string }) {
  const frame = isSummonFrame(appearance.frame) ? appearance.frame : "none";
  const mask = SUMMON_FRAMES[frame].mask;
  const src = summonFrameSrc(frame);
  const crop = appearance.portraitCrop ?? DEFAULT_CROP;
  const { width, height } = portraitSize(crop);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");

  return (
    <span className="character-token summon-token-art" aria-hidden="true">
      <span className="summon-token-window" style={{ backgroundColor: color, maskImage: mask ? `url("${base}${mask}.gif")` : undefined }}>
        {appearance.avatar ? (
          <img className="character-token-portrait" src={appearance.avatar} alt="" draggable={false}
            style={{ width: `${width * 100}%`, height: `${height * 100}%`, left: `${50 + crop.x * 100}%`, top: `${50 + crop.y * 100}%` }} />
        ) : <span className="token-initials summon-token-initials">{initials}</span>}
        {!src && appearance.color && (
          <span className="summon-token-edge" style={{ color, borderRadius: frame === "circle" ? "50%" : undefined }} />
        )}
      </span>
      {src && (
        <span className="summon-token-frame" data-tinted={!!appearance.color}>
          <img className="character-token-frame" src={src} alt="" draggable={false} />
          {appearance.color && <span className="summon-token-tint" style={{ backgroundColor: color, maskImage: `url("${src}")` }} />}
        </span>
      )}
    </span>
  );
}
