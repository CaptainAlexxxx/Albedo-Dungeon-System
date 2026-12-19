import { useEffect, useState } from "react";
import type { Item } from "@dnd/engine";
import { fetchImage, useNet } from "../net";
import { libraryItemIcon } from "./itemIcons";
import { GameIcon } from "./GameIcon";
export function ItemImage({ item }: { item: Item }) {
  const [loaded, setLoaded] = useState<{ path: string; url: string }>();
  const base = useNet((s) => s.url);
  const path = item.image;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let image = "";
    fetchImage(path, controller.signal)
      .then((url) => {
        if (controller.signal.aborted) URL.revokeObjectURL(url);
        else {
          image = url;
          setLoaded({ path, url });
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (image) URL.revokeObjectURL(image);
    };
  }, [base, path]);
  if (loaded && loaded.path === path) {
    const rotation = item.rotation ?? 0;
    return (
      <span className="item-art" aria-hidden="true">
        <img
          className={`item-image${rotation % 2 ? " quarter-turned" : ""}`}
          src={loaded.url}
          alt=""
          draggable={false}
          style={{ transform: `translate(-50%, -50%) rotate(${rotation * 90}deg)` }}
        />
      </span>
    );
  }
  if (!path && (item.icon || item.category)) {
    return (
      <span className={`item-icon cat-${item.category ?? "other"}`} aria-hidden="true">
        <GameIcon name={libraryItemIcon(item)} />
      </span>
    );
  }
  return (
    <span className="item-initial" aria-hidden="true">
      {item.name.trim().charAt(0).toUpperCase() || "·"}
    </span>
  );
}
