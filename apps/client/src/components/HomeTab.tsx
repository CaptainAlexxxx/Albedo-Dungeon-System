import { useEffect, useState } from "react";
import { HOME_IMAGE_DATA_LIMIT, type HomeImages } from "@dnd/engine";
import { useNet } from "../net";
import { useActive } from "../store";
import { HomeStash } from "./InventoryTab";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function HomePicture({ image, label, src, playerId }: {
  image: keyof HomeImages;
  label: string;
  src?: string;
  playerId?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError("");
    if (!IMAGE_TYPES.includes(file.type)) {
      setError("Нужна картинка JPG, PNG или WEBP");
      return;
    }
    setLoading(true);
    try {
      const bitmap = await createImageBitmap(file);
      let data: string;
      try {
        const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        data = canvas.toDataURL("image/webp", 0.8);
      } finally {
        bitmap.close();
      }
      if (!input.isConnected) return;
      if (data.length > HOME_IMAGE_DATA_LIMIT) {
        setError("Картинка слишком большая");
        return;
      }
      useNet.setState({ inventoryError: "" });
      if (!useNet.getState().send({ type: "home:image", playerId, image, data })) {
        setError("Соединение с кампанией потеряно");
      }
    } catch {
      setError("Не удалось открыть картинку");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card home-picture">
      <label>
        {label}
        <input type="file" accept={IMAGE_TYPES.join(",")} disabled={loading}
          onChange={(e) => void upload(e.currentTarget)} />
      </label>
      {src && <img src={src} alt={label} />}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
    </div>
  );
}

export function HomeTab() {
  const { c } = useActive();
  const playerId = useNet((s) => s.role === "gm" ? s.gmCharacters[c.id]?.playerId : undefined);
  const images = useNet((s) => s.role === "gm"
    ? s.gmHome && s.gmHome.playerId === playerId ? s.gmHome.images : null
    : s.homeImages);
  const [storage, setStorage] = useState<"personal" | "shared">("personal");

  useEffect(() => {
    if (playerId) useNet.getState().send({ type: "gm:homeView", playerId });
  }, [playerId]);

  return (
    <>
      <div className="tab-body">
        <div className="home-pictures">
          <HomePicture image="house" label="Картинка дома" src={images?.house} playerId={playerId} />
          <HomePicture image="room" label="Картинка комнаты" src={images?.room} playerId={playerId} />
        </div>
        <div className="row" role="group" aria-label="Склады дома">
          <button type="button" className={storage === "personal" ? "btn btn-primary" : "btn"}
            aria-pressed={storage === "personal"} onClick={() => setStorage("personal")}>Личный склад</button>
          <button type="button" className={storage === "shared" ? "btn btn-primary" : "btn"}
            aria-pressed={storage === "shared"} onClick={() => setStorage("shared")}>Общий склад</button>
        </div>
      </div>
      <HomeStash storage={storage} />
    </>
  );
}
