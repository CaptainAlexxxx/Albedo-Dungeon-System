import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  CLASS_DESIGN, characterClasses, classAbilities, classLearned, classPointType, classSkillBudget, classSkillGraph, classSkillPoints,
  graphLock, graphRoute, isConnected, learnClassSkill, type Character, type SkillGraph, type SkillNode,
} from "@dnd/engine";
import { useActive, useUpdate } from "../store";
import type { GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";
import { Empty } from "./common";
import { summonFrameSrc } from "./SummonToken";
import "./skill-tree.css";

const icons: Record<string, GameIconName> = {
  "second-wind": "heart-plus", "action-surge": "fulguro-punch", defense: "shield-reflect",
  archery: "eye-target", "extra-attack": "broadsword", indomitable: "heart-beats",
  "unarmed-fighting": "fist", throwing: "eye-target", resolve: "heart-beats", formation: "crossed-swords",
};

const graphEdges = (graph: SkillGraph) => graph.nodes.flatMap((node) => node.from
  .filter((parent) => !graph.byId.get(parent)?.from.includes(node.id) || node.id < parent)
  .map((parent) => {
    const start = graph.byId.get(parent) ?? { x: 0, y: 0 };
    const dx = node.x - start.x;
    const dy = node.y - start.y;
    return { parent, node: node.id, style: {
      left: start.x, top: start.y, width: Math.hypot(dx, dy), transform: "rotate(" + Math.atan2(dy, dx) + "rad)",
    } };
  }));

const origin = { x: 0, y: 0, zoom: .9 };
const clampZoom = (zoom: number) => Math.max(.2, Math.min(1.55, zoom));
const styleFrame = "--tree-frame-image";

function Frame({ icon, endpoint }: { icon: GameIconName; endpoint?: boolean }) {
  const frame = summonFrameSrc(endpoint ? "fifthed_border_medium" : "abstract_ring_1_flat");
  return <span className="tree-frame" aria-hidden="true" style={{ [styleFrame]: 'url("' + frame + '")' } as CSSProperties}>
    <GameIcon name={icon} />
  </span>;
}

function ClassTree({ c, readOnly, classId, label, graph }: {
  c: Character; readOnly: boolean; classId: string; label: string; graph: SkillGraph;
}) {
  const update = useUpdate();
  const [camera, setCamera] = useState(origin);
  const [nodeId, setNodeId] = useState(() => classId === "Fighter" ? "second-wind" : graph.nodes[0].id);
  const [search, setSearch] = useState("");
  const [dragging, setDragging] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; oldX: number; oldY: number } | undefined>(undefined);
  const forward = useMemo(() => graphEdges(graph), [graph]);
  const learned = useMemo(() => classLearned(c, classId), [c, classId]);
  const budget = classSkillBudget(c, classId);
  const points = classSkillPoints(c);
  const selected = graph.byId.get(nodeId)!;
  const resourceType = classPointType(c, classId);
  const cost = useMemo(() => new Map(classAbilities(c, classId).map((ability) =>
    [ability.fighterSkill ?? ability.id.slice(("class:" + classId + ":").length), ability.mp])), [c, classId]);
  const connected = (node: SkillNode) => isConnected(graph, node, learned);
  const normalized = search.trim().toLocaleLowerCase("ru");
  const results = normalized
    ? graph.nodes.filter((node) => node.name.toLocaleLowerCase("ru").includes(normalized)).slice(0, 8) : [];
  const lock = graphLock(graph, budget, selected.id, learned, points);
  const route = useMemo(() => graphRoute(graph, nodeId, learned), [graph, nodeId, learned]);
  const routeLinks = useMemo(() => new Set(route.slice(1).map((id, index) => [id, route[index]].sort().join("/"))), [route]);

  useEffect(() => {
    const area = viewport.current;
    if (!area) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = area.getBoundingClientRect();
      const px = event.clientX - rect.left - rect.width / 2;
      const py = event.clientY - rect.top - rect.height / 2;
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      setCamera((before) => {
        const zoom = clampZoom(before.zoom * Math.exp(-delta * .0018));
        const ratio = zoom / before.zoom;
        return { x: px - (px - before.x) * ratio, y: py - (py - before.y) * ratio, zoom };
      });
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, []);

  function changeZoom(factor: number) {
    setCamera((before) => {
      const zoom = clampZoom(before.zoom * factor);
      return { x: before.x * zoom / before.zoom, y: before.y * zoom / before.zoom, zoom };
    });
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, oldX: camera.x, oldY: camera.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    setCamera((before) => ({ ...before, x: start.oldX + event.clientX - start.x, y: start.oldY + event.clientY - start.y }));
  }

  function endPan() {
    drag.current = undefined;
    setDragging(false);
  }

  function locate(node: SkillNode) {
    setSearch("");
    setNodeId(node.id);
    setCamera((before) => ({ ...before, x: -node.x * before.zoom, y: -node.y * before.zoom }));
    viewport.current?.focus({ preventScroll: true });
  }

  return (
    <section className="tree-board" data-palette={CLASS_DESIGN[classId].color} aria-label={`Дерево навыков класса «${label}»`}>
      <div className="tree-toolbar">
        <h3>{label}</h3>
        <span className="tree-points" aria-live="polite">Очки навыков <strong>{points}</strong></span>
        <div className="tree-search">
          <input aria-label="Найти навык" placeholder="Найти навык" value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setSearch("");
              if (event.key === "Enter" && results[0]) locate(results[0]);
            }} />
          {normalized && <div className="tree-search-results">
            {results.length ? results.map((node) => <button key={node.id} type="button" onClick={() => locate(node)}>
              {node.name}<small>{node.group}</small>
            </button>) : <p>Навык не найден</p>}
          </div>}
        </div>
      </div>
      <div className="tree-stage">
        <div className="tree-map">
          <div ref={viewport} className="tree-viewport" role="region" aria-label="Карта связей навыков" tabIndex={0}
            data-dragging={dragging} onPointerDown={startPan} onPointerMove={movePan}
            onPointerUp={endPan} onLostPointerCapture={endPan} onPointerCancel={endPan}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              const pan = { ArrowUp: [0, 80], ArrowDown: [0, -80], ArrowLeft: [80, 0], ArrowRight: [-80, 0] }[event.key];
              if (pan) {
                event.preventDefault();
                setCamera((current) => ({ ...current, x: current.x + pan[0], y: current.y + pan[1] }));
              }
              if (event.key === "Home") { event.preventDefault(); setCamera(origin); }
              if (event.key === "+" || event.key === "=") { event.preventDefault(); changeZoom(1.2); }
              if (event.key === "-") { event.preventDefault(); changeZoom(1 / 1.2); }
              if (event.key === "Enter") { event.preventDefault(); setCamera(origin); }
            }}>
            <div className="tree-world" data-overview={camera.zoom < .55}
              style={{ transform: "translate(" + camera.x + "px," + camera.y + "px) scale(" + camera.zoom + ")" }}>
              <div className="tree-mark" aria-hidden="true" />
              {forward.map((edge) => (
                <span key={edge.parent + "/" + edge.node} className="tree-link" style={edge.style}
                  data-active={learned.has(edge.node) && (edge.parent === graph.root || learned.has(edge.parent))}
                  data-route={routeLinks.has([edge.parent, edge.node].sort().join("/"))} aria-hidden="true" />
              ))}
              {graph.headings.map((heading) => (
                <span key={heading.name + ":" + heading.x + ":" + heading.y} className="tree-heading" data-sector={heading.sector}
                  style={{ left: heading.x, top: heading.y }} aria-hidden="true">{heading.name}</span>
              ))}
              <div className="tree-origin" aria-hidden="true"><Frame icon="crossed-swords" /></div>
              {graph.nodes.map((node) => {
                const status = learned.has(node.id) ? "Изучен" : points > 0 && connected(node) ? "Доступен" : "Закрыт";
                return (
                  <button key={node.id} type="button" className="tree-node" style={{ left: node.x, top: node.y }}
                    data-state={status} data-capstone={!!node.capstone} aria-label={node.name + ", " + status}
                    aria-pressed={nodeId === node.id} tabIndex={node.id === nodeId || (connected(node) && !learned.has(node.id)) ? 0 : -1}
                    onClick={() => setNodeId(node.id)}>
                    <Frame endpoint={node.capstone} icon={icons[node.id] ?? ((node.rp || node.cost) ? "fist" : node.capstone ? "crossed-swords" : "skills")} />
                    <span className="tree-node-name">{node.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="tree-zoom" aria-label="Камера дерева">
            <button className="btn" type="button" aria-label="Уменьшить масштаб" onClick={() => changeZoom(1 / 1.25)} disabled={camera.zoom <= .2}>−</button>
            <button className="btn" type="button" aria-label="Увеличить масштаб" onClick={() => changeZoom(1.25)} disabled={camera.zoom >= 1.55}>+</button>
            <button className="btn" type="button" onClick={() => setCamera(origin)}>К началу</button>
          </div>
        </div>
        <aside className="tree-details" aria-label="Выбранный навык">
          <div className="tree-detail-frame"><Frame endpoint={selected.capstone}
            icon={icons[selected.id] ?? ((selected.rp || selected.cost) ? "fist" : "skills")} />
            <div><span>{selected.group}</span><h3>{selected.name}</h3></div>
          </div>
          <p>{selected.text}</p>
          {(selected.cost ?? selected.rp) && <p className="tree-rp">Применение: {cost.get(selected.id) ?? selected.cost ?? selected.rp} {resourceType}</p>}
          {route.length > 2 && <p className="tree-distance">Очков по кратчайшему пути: <strong>{route.length - 1}</strong></p>}
          {learned.has(selected.id) ? <span className="tree-learned">Изучено</span>
            : !readOnly && <button type="button" className="btn btn-primary" disabled={!!lock}
              onClick={() => update((character) => void learnClassSkill(character, classId, selected.id))}>Изучить за 1 очко</button>}
          {lock && !learned.has(selected.id) && <p className="small muted">{lock}</p>}
        </aside>
      </div>
    </section>
  );
}

export function SkillTreeTab() {
  const { c, readOnly } = useActive();
  const [classId, setClassId] = useState("");
  const classes = characterClasses(c);
  const active = classes.find((entry) => entry.id === classId) ?? classes[0];
  const graph = active && classSkillGraph(active.id);
  return (
    <div className="tab-body skill-tree">
      {classes.length > 1 && <div className="tree-tabs" role="group" aria-label="Деревья классов">
        {classes.map((entry) => (
          <button className="btn" type="button" key={entry.id} aria-pressed={entry.id === active?.id} onClick={() => setClassId(entry.id)}>
            {entry.label}
          </button>
        ))}
      </div>}
      {active && graph
        ? <ClassTree key={c.id + ":" + active.id} c={c} readOnly={readOnly} classId={active.id} label={active.label} graph={graph} />
        : <Empty>{active ? "Для этого класса дерево пока не заполнено." : "Выберите класс персонажа."}</Empty>}
    </div>
  );
}
