import { GAME_ICONS, type GameIconName } from "../gameIcons";

/** Иконка из набора game-icons.net; цвет берётся из `color`, размер — из CSS. */
export function GameIcon({ name, className, mirrored = false }: { name: GameIconName; className?: string; mirrored?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 512 512" aria-hidden="true" style={mirrored ? { transform: "scaleX(-1)" } : undefined}
      // Разметка берётся только из сгенерированного списка иконок, не из пользовательских данных.
      dangerouslySetInnerHTML={{ __html: GAME_ICONS[name] }} />
  );
}
