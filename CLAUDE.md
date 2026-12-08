# Правила проекта

## Иконки

- Все иконки в интерфейсе берём только с [game-icons.net](https://game-icons.net) (лицензия CC BY 3.0). Не рисуем SVG вручную, не берём другие наборы и не используем эмодзи вместо иконок.
- Порядок: впиши имя иконки в `ICONS` в `apps/client/scripts/game-icons.mjs`, запусти `npm run icons -w @dnd/client`, используй `<GameIcon name="..." />` из `apps/client/src/components/GameIcon.tsx`.
- `apps/client/src/gameIcons.ts` генерируется скриптом, руками не правим.
- Ссылка на авторов иконок временно убрана из интерфейса (декабрь 2026), позже вернём её в другое место. Стили `.app-credits` в `styles.css` оставлены для этого.
