import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Crosshair, Loader2, Minus, Plus, RotateCcw } from 'lucide-react';
import {
  buildTreeGraphIndex,
  diffPassiveTreeSpecs,
  findNearestTreeNode,
  findRefundDependentNodes,
  findShortestPathToNode,
  isVisibleTreeEdge,
  pobFrameKeyForState,
  searchTreeNodes,
  type PobNodeDeltaResult,
  type PobPassiveTreeEdit,
  type PobTreeGraph,
  type PobTreeNode,
} from '@poetoolkit/core';
import { cn } from '../../lib/utils.js';
import { deltaToneClass, formatSignedDelta, formatSignedPct } from './pob-format.js';
import { useTreeArtwork } from './useTreeArtwork.js';

/** Below this on-screen frame size (px) nodes are drawn as plain shapes, which read better tiny. */
const MIN_ART_FRAME_PX = 7;

/** Props for the interactive 60fps HTML5 Canvas passive tree viewer/editor. */
export interface PassiveTreeCanvasProps {
  /** Resolved upstream PoE 2 passive tree graph. */
  graph: PobTreeGraph;
  /** Currently allocated passive node IDs. */
  allocatedNodes: number[];
  /** Ordered planned progression node IDs. */
  plannedNodes: number[];
  /** Weapon Set I allocated node IDs. */
  weaponSet1Nodes?: number[];
  /** Weapon Set II allocated node IDs. */
  weaponSet2Nodes?: number[];
  /** Optional comparison spec node IDs for multi-spec diff overlay. */
  compareSpecNodes?: number[];
  /** Root anchor node IDs (active class start) for safe refund-subtree checks. */
  rootNodeIds: number[];
  /** Active build ID for debounced Lua hover stat deltas. */
  buildId?: string;
  /** Optional search string highlighting matching nodes. */
  searchQuery?: string;
  /** Active edit channel: main tree, Weapon Set I, or Weapon Set II. */
  weaponSetMode?: 'main' | 'set1' | 'set2';
  /** When set (with monotonic key), smoothly centers the camera on this node ID. */
  focusTarget?: { nodeId: number; nonce: number } | null;
  /**
   * Called with an incremental edit when the user left-clicks to allocate/refund nodes or
   * Shift+Clicks (or right-clicks) to toggle a node in the planned queue. Edits (not whole node
   * lists) are sent so rapid clicks compose instead of overwriting each other.
   */
  onEditTree?: (edit: PobPassiveTreeEdit) => void;
  /** Optional copy callback for copying hovered node names for PoE 2's Ctrl+F search. */
  onCopyNodeName?: (name: string) => void;
  /** The build's ascendancy: its portrait is drawn under the ascendancy tree (others dimmed). */
  ascendancyName?: string;
  /** Extra CSS classes on the container. */
  className?: string;
}

interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

function getNodeRadius(kind: PobTreeNode['kind']): number {
  switch (kind) {
    case 'keystone':
      return 52;
    case 'class-start':
      return 62;
    case 'ascendancy-start':
      return 48;
    case 'notable':
      return 38;
    case 'socket':
      return 36;
    case 'mastery':
      return 32;
    case 'attribute':
      return 24;
    default:
      return 25;
  }
}

/**
 * Interactive 60fps HTML5 Canvas renderer for Path of Exile 2's upstream `TreeData` graph.
 *
 * Features DPR scaling, viewport culling, spatial-grid O(1) hover hit-testing, curved orbit arcs,
 * BFS shortest-path highlighting, multi-spec diff overlays, planned progression step badges,
 * and debounced upstream Lua `evaluateNodeDelta()` hover tooltips.
 */
export function PassiveTreeCanvas({
  graph,
  allocatedNodes,
  plannedNodes,
  weaponSet1Nodes = [],
  weaponSet2Nodes = [],
  compareSpecNodes,
  rootNodeIds,
  buildId,
  searchQuery = '',
  weaponSetMode = 'main',
  focusTarget,
  onEditTree,
  onCopyNodeName,
  ascendancyName,
  className,
}: PassiveTreeCanvasProps) {
  const artwork = useTreeArtwork(graph, ascendancyName);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState({ width: 800, height: 500 });
  const [camera, setCamera] = useState<CameraState>(() => ({
    x: (graph.bounds.minX + graph.bounds.maxX) / 2,
    y: (graph.bounds.minY + graph.bounds.maxY) / 2,
    zoom: 0.045,
  }));
  const [hoveredNode, setHoveredNode] = useState<PobTreeNode | null>(null);
  const [hoverScreenPos, setHoverScreenPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [nodeDelta, setNodeDelta] = useState<PobNodeDeltaResult | null>(null);
  const [deltaLoading, setDeltaLoading] = useState(false);

  const draggingRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camX: number;
    camY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, camX: 0, camY: 0 });

  const index = useMemo(() => buildTreeGraphIndex(graph, 420), [graph]);
  const allocatedSet = useMemo(() => new Set(allocatedNodes), [allocatedNodes]);
  const plannedIndexMap = useMemo(() => {
    const m = new Map<number, number>();
    let step = 1;
    for (const id of plannedNodes) {
      if (!allocatedSet.has(id) && !m.has(id)) {
        m.set(id, step++);
      }
    }
    return m;
  }, [plannedNodes, allocatedSet]);
  const set1Set = useMemo(() => new Set(weaponSet1Nodes), [weaponSet1Nodes]);
  const set2Set = useMemo(() => new Set(weaponSet2Nodes), [weaponSet2Nodes]);
  const searchMatches = useMemo(() => searchTreeNodes(graph, searchQuery), [graph, searchQuery]);

  const specDiff = useMemo(() => {
    if (!compareSpecNodes || compareSpecNodes.length === 0) return null;
    const diff = diffPassiveTreeSpecs(allocatedNodes, compareSpecNodes);
    return {
      added: new Set(diff.added),
      removed: new Set(diff.removed),
    };
  }, [allocatedNodes, compareSpecNodes]);

  // Measure container dynamically via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Center on active class start / allocated centroid when graph mounts or focusTarget changes
  const centerOnWorld = useCallback((wx: number, wy: number, targetZoom?: number) => {
    setCamera((prev) => ({
      x: wx,
      y: wy,
      zoom: targetZoom ?? Math.max(prev.zoom, 0.14),
    }));
  }, []);

  const resetView = useCallback(() => {
    const startNode =
      rootNodeIds.map((id) => index.byId.get(id)).find(Boolean) ??
      allocatedNodes.map((id) => index.byId.get(id)).find(Boolean);
    if (startNode) {
      setCamera({ x: startNode.x, y: startNode.y, zoom: 0.085 });
      return;
    }
    const spanX = Math.max(1000, graph.bounds.maxX - graph.bounds.minX);
    const spanY = Math.max(1000, graph.bounds.maxY - graph.bounds.minY);
    const fitZoom = Math.min(size.width / spanX, size.height / spanY) * 0.85;
    setCamera({
      x: (graph.bounds.minX + graph.bounds.maxX) / 2,
      y: (graph.bounds.minY + graph.bounds.maxY) / 2,
      zoom: Math.max(0.02, Math.min(0.18, fitZoom)),
    });
  }, [allocatedNodes, graph.bounds, index.byId, rootNodeIds, size.height, size.width]);

  const initialCenteredRef = useRef(false);
  useEffect(() => {
    if (!initialCenteredRef.current && graph.nodes.length > 0) {
      initialCenteredRef.current = true;
      resetView();
    }
  }, [graph.nodes.length, resetView]);

  useEffect(() => {
    if (!focusTarget) return;
    const node = index.byId.get(focusTarget.nodeId);
    if (node) {
      centerOnWorld(node.x, node.y, 0.16);
    }
  }, [focusTarget, index.byId, centerOnWorld]);

  // Compute hovered preview path (allocate shortest BFS path OR refund dependent subtree)
  const hoverPreview = useMemo(() => {
    if (!hoveredNode || hoveredNode.kind === 'mastery') {
      return { action: 'allocate' as const, pathNodeIds: [] as number[], pathSet: new Set<number>() };
    }
    if (allocatedSet.has(hoveredNode.id)) {
      const removed = findRefundDependentNodes(index, allocatedSet, hoveredNode.id, rootNodeIds);
      return { action: 'refund' as const, pathNodeIds: removed, pathSet: new Set(removed) };
    }
    const path =
      allocatedSet.size > 0
        ? findShortestPathToNode(index, allocatedSet, hoveredNode.id)
        : [hoveredNode.id];
    return { action: 'allocate' as const, pathNodeIds: path, pathSet: new Set(path) };
  }, [hoveredNode, allocatedSet, index, rootNodeIds]);

  // Debounced (120ms) upstream Lua hover stat delta evaluation
  useEffect(() => {
    if (!hoveredNode || !buildId || hoverPreview.pathNodeIds.length === 0) {
      setNodeDelta(null);
      setDeltaLoading(false);
      return;
    }
    let cancelled = false;
    setDeltaLoading(true);
    const timer = setTimeout(() => {
      void window.poetoolkit
        .pobEvaluateNodeDelta({
          buildId,
          nodeId: hoveredNode.id,
          nodeName: hoveredNode.name,
          action: hoverPreview.action,
          pathNodeIds: hoverPreview.pathNodeIds,
        })
        .then((res) => {
          if (!cancelled) {
            setNodeDelta(res);
            setDeltaLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setNodeDelta(null);
            setDeltaLoading(false);
          }
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [buildId, hoveredNode, hoverPreview.action, hoverPreview.pathNodeIds]);

  const screenToWorld = useCallback(
    (sx: number, sy: number) => ({
      wx: (sx - size.width / 2) / camera.zoom + camera.x,
      wy: (sy - size.height / 2) / camera.zoom + camera.y,
    }),
    [camera.x, camera.y, camera.zoom, size.height, size.width],
  );

  // Main 60fps Canvas Draw Effect
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(size.width * dpr);
    const targetHeight = Math.round(size.height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    const halfW = size.width / (2 * camera.zoom) + 250;
    const halfH = size.height / (2 * camera.zoom) + 250;
    const minVisX = camera.x - halfW;
    const maxVisX = camera.x + halfW;
    const minVisY = camera.y - halfH;
    const maxVisY = camera.y + halfH;

    ctx.save();
    ctx.translate(size.width / 2, size.height / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    // 0. Ascendancy portraits (upstream artwork) under the ascendancy trees; the build's own
    // ascendancy is bright, the class's others dimmed, and replaced variants hidden like upstream.
    for (const bg of graph.art?.ascendancyBackgrounds ?? []) {
      if (bg.replaceBy && bg.replaceBy === ascendancyName) continue;
      if (bg.replace && bg.name !== ascendancyName) continue;
      const half = Math.max(bg.width, bg.height) / 2;
      if (bg.x + half < minVisX || bg.x - half > maxVisX || bg.y + half < minVisY || bg.y - half > maxVisY) {
        continue;
      }
      const portrait = artwork.sprite(bg.image);
      if (!portrait) continue;
      const { rect } = portrait.ref;
      ctx.globalAlpha = bg.name === ascendancyName ? 0.9 : 0.3;
      ctx.drawImage(
        portrait.image,
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        bg.x - bg.width / 2,
        bg.y - bg.height / 2,
        bg.width,
        bg.height,
      );
    }
    ctx.globalAlpha = 1;

    // 1. Draw edges (culled by viewport bounds)
    const previewEdgeSet = hoverPreview.pathSet;
    for (const edge of graph.edges) {
      const a = index.byId.get(edge.from);
      const b = index.byId.get(edge.to);
      if (!a || !b) continue;
      if (!isVisibleTreeEdge(a, b)) continue;

      if (
        (a.x < minVisX && b.x < minVisX) ||
        (a.x > maxVisX && b.x > maxVisX) ||
        (a.y < minVisY && b.y < minVisY) ||
        (a.y > maxVisY && b.y > maxVisY)
      ) {
        continue;
      }

      const bothAlloc = allocatedSet.has(edge.from) && allocatedSet.has(edge.to);
      const isPreviewEdge =
        (previewEdgeSet.has(edge.from) || allocatedSet.has(edge.from)) &&
        (previewEdgeSet.has(edge.to) || allocatedSet.has(edge.to)) &&
        (previewEdgeSet.has(edge.from) || previewEdgeSet.has(edge.to));
      const isPlannedEdge =
        (plannedIndexMap.has(edge.from) || allocatedSet.has(edge.from)) &&
        (plannedIndexMap.has(edge.to) || allocatedSet.has(edge.to)) &&
        (plannedIndexMap.has(edge.from) || plannedIndexMap.has(edge.to));

      if (isPreviewEdge) {
        ctx.strokeStyle = hoverPreview.action === 'refund' ? '#f87171' : '#38bdf8';
        ctx.lineWidth = 14;
      } else if (bothAlloc) {
        const isSet1 = set1Set.has(edge.from) || set1Set.has(edge.to);
        const isSet2 = set2Set.has(edge.from) || set2Set.has(edge.to);
        ctx.strokeStyle = isSet1 ? '#f43f5e' : isSet2 ? '#34d399' : '#f59e0b';
        ctx.lineWidth = 12;
      } else if (isPlannedEdge) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 10;
      } else {
        ctx.strokeStyle = 'rgba(113, 113, 122, 0.34)';
        ctx.lineWidth = 6;
      }

      ctx.beginPath();
      if (
        edge.isOrbitArc &&
        edge.cx !== undefined &&
        edge.cy !== undefined &&
        edge.radius !== undefined &&
        edge.startAngle !== undefined &&
        edge.endAngle !== undefined
      ) {
        ctx.arc(
          edge.cx,
          edge.cy,
          edge.radius,
          edge.startAngle,
          edge.endAngle,
          Boolean(edge.counterclockwise),
        );
      } else {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }

    // 2. Draw nodes (culled by viewport bounds)
    const drawLabels = camera.zoom >= 0.085;
    for (const node of graph.nodes) {
      if (node.x < minVisX || node.x > maxVisX || node.y < minVisY || node.y > maxVisY) {
        continue;
      }

      const r = getNodeRadius(node.kind);
      const isAlloc = allocatedSet.has(node.id);
      const plannedStep = plannedIndexMap.get(node.id);
      const isPreview = previewEdgeSet.has(node.id);
      const isHovered = hoveredNode?.id === node.id;
      const isSearchMatch = searchMatches.has(node.id);
      const isSet1 = set1Set.has(node.id);
      const isSet2 = set2Set.has(node.id);
      const diffAdded = specDiff?.added.has(node.id) ?? false;
      const diffRemoved = specDiff?.removed.has(node.id) ?? false;

      // Search halo
      if (isSearchMatch) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 24, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(232, 121, 249, 0.24)';
        ctx.fill();
        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 7;
        ctx.stroke();
      }

      // Planned progression dashed halo
      if (plannedStep !== undefined && !isAlloc) {
        ctx.save();
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 14, 0, Math.PI * 2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.restore();
      }

      // Spec diff ring
      if (diffAdded || diffRemoved) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 18, 0, Math.PI * 2);
        ctx.strokeStyle = diffAdded ? '#34d399' : '#f87171';
        ctx.lineWidth = 7;
        ctx.stroke();
      }

      // Upstream artwork (icon + state frame) when zoomed in enough; plain shapes otherwise or when
      // a sprite is missing (see the artwork drift report).
      let drewArt = false;
      if (artwork.ready && camera.zoom * (node.frameSize?.w ?? 80) >= MIN_ART_FRAME_PX) {
        const icon = artwork.sprite(node.icon);
        const frameState = isAlloc
          ? 'alloc'
          : isPreview && hoverPreview.action === 'allocate'
            ? 'path'
            : 'unalloc';
        const frame = node.frame ? artwork.sprite(pobFrameKeyForState(node.frame, frameState)) : null;
        if (icon || frame) {
          drewArt = true;
          if (icon) {
            const w = node.iconSize?.w ?? icon.ref.rect.w;
            const h = node.iconSize?.h ?? icon.ref.rect.h;
            ctx.globalAlpha = isAlloc || isPreview ? 1 : 0.55;
            const { rect } = icon.ref;
            ctx.drawImage(icon.image, rect.x, rect.y, rect.w, rect.h, node.x - w / 2, node.y - h / 2, w, h);
            ctx.globalAlpha = 1;
          }
          let ringRadius = r;
          if (frame) {
            const w = node.frameSize?.w ?? frame.ref.rect.w;
            const h = node.frameSize?.h ?? frame.ref.rect.h;
            const { rect } = frame.ref;
            ctx.drawImage(frame.image, rect.x, rect.y, rect.w, rect.h, node.x - w / 2, node.y - h / 2, w, h);
            ringRadius = Math.max(w, h) / 2;
          }
          // Frames cannot show hover, refunds, or weapon sets: keep a thin ring for those.
          const ring = isHovered
            ? '#fef08a'
            : isPreview && hoverPreview.action === 'refund'
              ? '#f87171'
              : isAlloc && isSet1
                ? '#fda4af'
                : isAlloc && isSet2
                  ? '#6ee7b7'
                  : null;
          if (ring) {
            ctx.beginPath();
            ctx.arc(node.x, node.y, ringRadius + 6, 0, Math.PI * 2);
            ctx.strokeStyle = ring;
            ctx.lineWidth = isHovered ? 10 : 7;
            ctx.stroke();
          }
        }
      }

      // Main node shape (fallback)
      if (!drewArt) {
      ctx.beginPath();
      if (node.kind === 'keystone') {
        // Diamond/octagon feel for Keystones
        for (let i = 0; i < 8; i++) {
          const ang = (i * Math.PI) / 4 + Math.PI / 8;
          const px = node.x + Math.cos(ang) * r;
          const py = node.y + Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else if (node.kind === 'socket') {
        ctx.rect(node.x - r * 0.85, node.y - r * 0.85, r * 1.7, r * 1.7);
      } else {
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
      }

      if (isAlloc) {
        ctx.fillStyle = isSet1
          ? '#be123c'
          : isSet2
            ? '#047857'
            : node.kind === 'keystone'
              ? '#f59e0b'
              : node.kind === 'notable'
                ? '#d97706'
                : '#b45309';
      } else if (isPreview) {
        ctx.fillStyle = hoverPreview.action === 'refund' ? '#7f1d1d' : '#0369a1';
      } else if (node.kind === 'class-start') {
        ctx.fillStyle = '#3f3f46';
      } else if (node.kind === 'keystone') {
        ctx.fillStyle = '#272038';
      } else if (node.kind === 'notable') {
        ctx.fillStyle = '#1f2937';
      } else if (node.kind === 'socket') {
        ctx.fillStyle = '#172554';
      } else {
        ctx.fillStyle = '#14171f';
      }
      ctx.fill();

      ctx.lineWidth = isHovered ? 12 : isAlloc ? 9 : node.kind === 'keystone' || node.kind === 'notable' ? 7 : 5;
      ctx.strokeStyle = isHovered
        ? '#fef08a'
        : isPreview
          ? hoverPreview.action === 'refund'
            ? '#f87171'
            : '#38bdf8'
          : isAlloc
            ? isSet1
              ? '#fda4af'
              : isSet2
                ? '#6ee7b7'
                : '#fcd34d'
            : node.kind === 'keystone'
              ? '#c084fc'
              : node.kind === 'notable'
                ? '#d4a359'
                : node.kind === 'socket'
                  ? '#60a5fa'
                  : '#52525b';
      ctx.stroke();
      }

      // Step badge for Planned Progression Queue
      if (plannedStep !== undefined && !isAlloc && camera.zoom >= 0.05) {
        ctx.fillStyle = '#0284c7';
        ctx.beginPath();
        ctx.arc(node.x + r * 0.72, node.y - r * 0.72, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 24px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(plannedStep), node.x + r * 0.72, node.y - r * 0.72);
      }

      // Notable / Keystone / Class labels when zoomed in
      if (
        drawLabels &&
        (node.kind === 'keystone' || node.kind === 'notable' || node.kind === 'class-start')
      ) {
        ctx.fillStyle = isAlloc ? '#fef3c7' : '#d4d4d8';
        ctx.font =
          node.kind === 'keystone' ? 'bold 34px sans-serif' : '600 28px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(node.name, node.x, node.y + r + 10);
      }
    }

    ctx.restore();
  }, [
    allocatedSet,
    artwork,
    ascendancyName,
    camera.x,
    camera.y,
    camera.zoom,
    graph.edges,
    graph.nodes,
    hoverPreview.action,
    hoverPreview.pathSet,
    hoveredNode?.id,
    index.byId,
    plannedIndexMap,
    searchMatches,
    set1Set,
    set2Set,
    size.height,
    size.width,
    specDiff,
  ]);

  // Pointer & Wheel interaction handlers
  const handleWheel = (ev: React.WheelEvent<HTMLCanvasElement>) => {
    ev.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
    const nextZoom = Math.max(0.018, Math.min(0.45, camera.zoom * factor));
    const nextX = before.wx - (sx - size.width / 2) / nextZoom;
    const nextY = before.wy - (sy - size.height / 2) / nextZoom;
    setCamera({ x: nextX, y: nextY, zoom: nextZoom });
  };

  const handleMouseDown = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    if (ev.button !== 0) return;
    draggingRef.current = {
      active: true,
      moved: false,
      startX: ev.clientX,
      startY: ev.clientY,
      camX: camera.x,
      camY: camera.y,
    };
  };

  const handleMouseMove = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    setHoverScreenPos({ x: sx, y: sy });

    if (draggingRef.current.active) {
      const dx = ev.clientX - draggingRef.current.startX;
      const dy = ev.clientY - draggingRef.current.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        draggingRef.current.moved = true;
      }
      setCamera((prev) => ({
        ...prev,
        x: draggingRef.current.camX - dx / prev.zoom,
        y: draggingRef.current.camY - dy / prev.zoom,
      }));
      return;
    }

    const { wx, wy } = screenToWorld(sx, sy);
    const hitRadius = Math.max(70, 26 / camera.zoom);
    const found = findNearestTreeNode(index, wx, wy, hitRadius);
    if (found?.id !== hoveredNode?.id) {
      setHoveredNode(found);
    }
  };

  const applyPlannedToggle = (node: PobTreeNode) => {
    if (!onEditTree || allocatedSet.has(node.id)) return;
    if (plannedIndexMap.has(node.id)) {
      onEditTree({ unplan: [node.id] });
      return;
    }
    const existingSeed = new Set<number>([...allocatedNodes, ...plannedNodes]);
    const path =
      existingSeed.size > 0
        ? findShortestPathToNode(index, existingSeed, node.id)
        : [node.id];
    const additions = path.length > 0 ? path : [node.id];
    onEditTree({ plan: additions.filter((id) => !allocatedSet.has(id)) });
  };

  const handleMouseUp = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const wasMoved = draggingRef.current.moved;
    draggingRef.current.active = false;
    if (wasMoved || ev.button !== 0 || !hoveredNode) return;

    if (ev.shiftKey) {
      applyPlannedToggle(hoveredNode);
      return;
    }

    if (!onEditTree || hoverPreview.pathNodeIds.length === 0) return;

    if (hoverPreview.action === 'refund') {
      onEditTree({ refund: hoverPreview.pathNodeIds });
    } else {
      onEditTree({
        allocate: hoverPreview.pathNodeIds,
        ...(weaponSetMode === 'set1' || weaponSetMode === 'set2' ? { weaponSet: weaponSetMode } : {}),
      });
    }
  };

  const handleContextMenu = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    ev.preventDefault();
    if (hoveredNode) {
      applyPlannedToggle(hoveredNode);
    }
  };

  // Keep hover tooltip inside canvas bounds
  const tooltipLeft = Math.min(Math.max(12, hoverScreenPos.x + 16), Math.max(12, size.width - 310));
  const tooltipTop = Math.min(Math.max(12, hoverScreenPos.y + 16), Math.max(12, size.height - 220));

  return (
    <div
      ref={containerRef}
      className={cn('relative h-full w-full overflow-hidden select-none', className)}
    >
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          draggingRef.current.active = false;
          setHoveredNode(null);
        }}
        onContextMenu={handleContextMenu}
        className="h-full w-full cursor-grab active:cursor-grabbing"
      />

      {/* Zoom & Reset Controls */}
      <div className="pointer-events-auto absolute right-3 bottom-3 flex flex-col gap-1 rounded-xl border border-zinc-700/80 bg-obsidian-950/90 p-1 shadow-xl backdrop-blur-md">
        <button
          type="button"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(0.45, c.zoom * 1.25) }))}
          title="Zoom in"
          className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-amber-300"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.018, c.zoom / 1.25) }))}
          title="Zoom out"
          className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-amber-300"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="Center on class start"
          className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-amber-300"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            setCamera({
              x: (graph.bounds.minX + graph.bounds.maxX) / 2,
              y: (graph.bounds.minY + graph.bounds.maxY) / 2,
              zoom: 0.035,
            })
          }
          title="Fit full PoE 2 tree"
          className="rounded-lg p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-amber-300"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Rich Floating Node Tooltip + Upstream Lua Stat Delta */}
      {hoveredNode && (
        <div
          style={{ left: tooltipLeft, top: tooltipTop }}
          className="pointer-events-none absolute z-30 w-72 rounded-xl border border-amber-500/40 bg-obsidian-950/96 p-2.5 text-xs shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-amber-200">{hoveredNode.name}</div>
              <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                {hoveredNode.ascendancyName ? `${hoveredNode.ascendancyName} · ` : ''}
                {hoveredNode.kind}
                {allocatedSet.has(hoveredNode.id)
                  ? ' · Allocated'
                  : plannedIndexMap.has(hoveredNode.id)
                    ? ` · Planned #${plannedIndexMap.get(hoveredNode.id)}`
                    : ''}
              </div>
            </div>
            {hoverPreview.pathNodeIds.length > 0 && (
              <span
                className={cn(
                  'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold',
                  hoverPreview.action === 'refund'
                    ? 'bg-red-500/20 text-red-300'
                    : 'bg-sky-500/20 text-sky-300',
                )}
              >
                {hoverPreview.action === 'refund'
                  ? `-${hoverPreview.pathNodeIds.length} pt`
                  : `+${hoverPreview.pathNodeIds.length} pt`}
              </span>
            )}
          </div>

          {hoveredNode.stats.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 border-t border-zinc-800 pt-1.5 text-[11px] text-sky-200">
              {hoveredNode.stats.slice(0, 8).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}

          {buildId && hoverPreview.pathNodeIds.length > 0 && (
            <div className="mt-2 border-t border-zinc-800 pt-1.5">
              {deltaLoading ? (
                <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                  <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                  Calculating exact Lua delta...
                </div>
              ) : nodeDelta && nodeDelta.nodeId === hoveredNode.id ? (
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px]">
                  <span className={deltaToneClass(nodeDelta.delta.dpsDelta)}>
                    DPS: {formatSignedDelta(nodeDelta.delta.dpsDelta)} ({formatSignedPct(nodeDelta.delta.dpsDeltaPct)})
                  </span>
                  <span className={deltaToneClass(nodeDelta.delta.ehpDelta)}>
                    EHP: {formatSignedDelta(nodeDelta.delta.ehpDelta)} ({formatSignedPct(nodeDelta.delta.ehpDeltaPct)})
                  </span>
                  {Math.abs(nodeDelta.delta.lifeDelta) >= 0.5 && (
                    <span className={deltaToneClass(nodeDelta.delta.lifeDelta)}>
                      Life: {formatSignedDelta(nodeDelta.delta.lifeDelta)}
                    </span>
                  )}
                  {Math.abs(nodeDelta.delta.energyShieldDelta) >= 0.5 && (
                    <span className={deltaToneClass(nodeDelta.delta.energyShieldDelta)}>
                      ES: {formatSignedDelta(nodeDelta.delta.energyShieldDelta)}
                    </span>
                  )}
                  {Math.abs(nodeDelta.delta.spiritDelta) >= 0.5 && (
                    <span className={deltaToneClass(nodeDelta.delta.spiritDelta)}>
                      Spirit: {formatSignedDelta(nodeDelta.delta.spiritDelta)}
                    </span>
                  )}
                  {(nodeDelta.delta.strDelta !== 0 ||
                    nodeDelta.delta.dexDelta !== 0 ||
                    nodeDelta.delta.intDelta !== 0) && (
                    <span className="col-span-2 text-zinc-300">
                      Attr:{' '}
                      {[
                        nodeDelta.delta.strDelta ? `${formatSignedDelta(nodeDelta.delta.strDelta)} Str` : '',
                        nodeDelta.delta.dexDelta ? `${formatSignedDelta(nodeDelta.delta.dexDelta)} Dex` : '',
                        nodeDelta.delta.intDelta ? `${formatSignedDelta(nodeDelta.delta.intDelta)} Int` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          )}

          <div className="mt-1.5 flex items-center justify-between border-t border-zinc-800/70 pt-1 text-[9px] text-zinc-500">
            <span>Click: Allocate/Refund · Shift/Right-Click: Plan</span>
            {onCopyNodeName && (
              <span className="inline-flex items-center gap-0.5 text-amber-300/80">
                <Copy className="h-2.5 w-2.5" />
                Ctrl+F ready
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
