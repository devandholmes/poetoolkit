/**
 * Passive tree artwork helpers shared by the desktop host, the renderer, and CI: `pob-asset://`
 * URLs for upstream WebP sheets, sprite lookup, which sheets a view needs, and the **artwork drift
 * report** that tells a maintainer (or an AI agent) exactly what to change when upstream
 * `PathOfBuilding-PoE2` alters its tree artwork format. See `docs/guide/pob-upkeep.md`.
 *
 * @module
 */
import type {
  PobTreeArt,
  PobTreeGraph,
  PobTreeNode,
  PobTreeArtReportSummary,
  PobTreeNodeFrame,
  PobTreeSpriteRect,
} from './types.js';

/** Custom URL scheme the desktop host serves tree artwork sheets on. */
export const POB_ASSET_SCHEME = 'pob-asset';

/**
 * Fixed hostname inside `pob-asset://` URLs. Putting a bare numeric runtime version (`0.26.0`)
 * directly in the host of a Chromium standard scheme triggers IPv4 canonicalization (`0.26.0.0`),
 * so the runtime version lives in the first path segment instead.
 */
export const POB_ASSET_HOST = 'runtime';

/**
 * Builds the `pob-asset://` URL of a tree artwork sheet.
 *
 * @param runtimeVersion - Installed runtime version (e.g. `0.26.0`).
 * @param treeVersion - Tree data version (e.g. `1_0`).
 * @param sheet - Sheet file name (e.g. `skills.webp`).
 * @returns The asset URL, e.g. `pob-asset://runtime/0.26.0/1_0/skills.webp`.
 */
export function pobAssetUrl(runtimeVersion: string, treeVersion: string, sheet: string): string {
  return `${POB_ASSET_SCHEME}://${POB_ASSET_HOST}/${encodeURIComponent(runtimeVersion)}/${encodeURIComponent(treeVersion)}/${encodeURIComponent(sheet)}`;
}

/** Where a sprite lives: its sheet file and pixel rectangle. */
export interface PobTreeSpriteRef {
  /** Sheet file name (e.g. `skills.webp`). */
  sheet: string;
  /** Pixel rectangle inside the sheet. */
  rect: PobTreeSpriteRect;
}

/**
 * Indexes every sprite key of an artwork manifest to its sheet and rectangle.
 *
 * @param art - Artwork manifest from {@link PobTreeGraph.art}.
 * @returns Sprite key → location (empty when the graph has no drawable sheets).
 */
export function buildPobTreeSpriteIndex(art: PobTreeArt | undefined): Map<string, PobTreeSpriteRef> {
  const index = new Map<string, PobTreeSpriteRef>();
  for (const [sheet, entries] of Object.entries(art?.sheets ?? {})) {
    for (const [key, rect] of Object.entries(entries)) {
      if (!index.has(key)) index.set(key, { sheet, rect });
    }
  }
  return index;
}

/** Allocation state used to pick a node's frame sprite. */
export type PobTreeFrameState = 'alloc' | 'path' | 'unalloc';

/**
 * Picks the frame sprite key for a node state.
 *
 * @param frame - The node's frame keys.
 * @param state - Allocated, on the current allocation path, or unallocated.
 * @returns Sprite key.
 */
export function pobFrameKeyForState(frame: PobTreeNodeFrame, state: PobTreeFrameState): string {
  return state === 'alloc' ? frame.alloc : state === 'path' ? frame.path : frame.unalloc;
}

/**
 * Lists the sheets a tree view needs: the sheets holding node icons and frames, plus the sheet
 * holding the portrait of `ascendancyName` (portrait sheets are large, so only one is loaded).
 *
 * @param graph - Exported passive tree graph.
 * @param ascendancyName - The build's ascendancy, when one is chosen.
 * @returns Sheet file names, icons/frames first.
 */
export function selectPobTreeArtSheets(graph: PobTreeGraph, ascendancyName?: string): string[] {
  const index = buildPobTreeSpriteIndex(graph.art);
  if (index.size === 0) return [];
  const sheets = new Set<string>();
  for (const node of graph.nodes) {
    if (node.icon) {
      const ref = index.get(node.icon);
      if (ref) sheets.add(ref.sheet);
    }
    if (node.frame) {
      for (const key of [node.frame.alloc, node.frame.path, node.frame.unalloc]) {
        const ref = index.get(key);
        if (ref) sheets.add(ref.sheet);
      }
    }
  }
  if (ascendancyName && ascendancyName !== 'None') {
    const bg = graph.art?.ascendancyBackgrounds.find((b) => b.name === ascendancyName);
    const ref = bg ? index.get(bg.image) : undefined;
    if (ref) sheets.add(ref.sheet);
  }
  return [...sheets];
}

/** Stable codes of {@link PobTreeArtIssue}; each maps to a section of `docs/guide/pob-upkeep.md`. */
export const POB_TREE_ART_ISSUE_CODES = [
  'BRIDGE_FIELD_MISSING',
  'UNSUPPORTED_ART_FORMAT',
  'MISSING_SHEET_FILE',
  'UNRESOLVED_NODE_ICON',
  'UNRESOLVED_NODE_FRAME',
  'UNRESOLVED_ASCENDANCY_ART',
  'MISSING_ASCENDANCY_ART',
  'UNKNOWN_NODE_FLAG',
] as const;

/** One stable artwork issue code. */
export type PobTreeArtIssueCode = (typeof POB_TREE_ART_ISSUE_CODES)[number];

/** One finding of {@link buildPobTreeArtReport}. */
export interface PobTreeArtIssue {
  /** Stable code; branch on it, never on `message`. */
  code: PobTreeArtIssueCode;
  /** `error`: artwork cannot be drawn at all; `warn`: some items fall back to plain shapes; `info`: expected. */
  severity: 'error' | 'warn' | 'info';
  /** Human-readable summary. */
  message: string;
  /** Total affected items. */
  count: number;
  /** Up to 10 affected keys/IDs, for quick diagnosis. */
  samples: string[];
  /** Where to change code to fix it. */
  fixHint: string;
}

/** Artwork health of one exported tree version. */
export interface PobTreeArtReport {
  /** Tree data version (e.g. `1_0`). */
  treeVersion: string;
  /** Runtime version that exported the graph. */
  runtimeVersion: string;
  /** `ok`: everything resolves; `degraded`: some items fall back; `unsupported`: nothing drawable. */
  status: 'ok' | 'degraded' | 'unsupported';
  /** Totals for a quick summary line. */
  counts: {
    /** Drawable sheets. */
    sheets: number;
    /** Nodes with a resolved icon. */
    icons: number;
    /** Nodes with a resolved frame. */
    frames: number;
    /** Resolved ascendancy portraits. */
    ascendancyPortraits: number;
  };
  /** Findings, most severe first. */
  issues: PobTreeArtIssue[];
}

/** Node types upstream marks with `is*` flags that the Lua export already understands. */
export const POB_KNOWN_NODE_FLAGS: readonly string[] = [
  'isNotable',
  'isKeystone',
  'isJewelSocket',
  'isAscendancyStart',
  'isOnlyImage',
  'isAttribute',
  'isMultipleChoice',
  'isMultipleChoiceOption',
  'isMultipleChoiceVariant',
  'isSwitchable',
  'isFreeAllocate',
];

const BRIDGE_FILE = 'apps/desktop/src/main/pob/lua-transpiler.ts (__poetoolkit_export_tree)';

function issue(
  code: PobTreeArtIssueCode,
  severity: PobTreeArtIssue['severity'],
  message: string,
  items: readonly string[],
  fixHint: string,
): PobTreeArtIssue {
  return { code, severity, message, count: items.length, samples: items.slice(0, 10), fixHint };
}

function needsFrame(node: PobTreeNode): boolean {
  return node.kind !== 'class-start';
}

function needsIcon(node: PobTreeNode): boolean {
  return node.kind !== 'class-start' && node.kind !== 'socket';
}

/**
 * Checks that every node icon, node frame, and ascendancy portrait of an exported tree resolves to
 * a sprite in a drawable sheet, and flags upstream format changes the export does not understand.
 *
 * Run it when a runtime is installed or a tree is first exported, and in CI when the bundled
 * snapshot is refreshed. Issue codes are stable and documented in `docs/guide/pob-upkeep.md`.
 *
 * @param graph - Exported passive tree graph (with {@link PobTreeGraph.art}).
 * @param options - `presentSheets`: sheet files that exist on disk (omit to skip that check);
 *   `unknownNodeFlags`: upstream `is*` node flag counts to check (defaults to
 *   `graph.diagnostics.nodeFlags`); flags in {@link POB_KNOWN_NODE_FLAGS} are ignored.
 * @returns The report.
 */
export function buildPobTreeArtReport(
  graph: PobTreeGraph,
  options: { presentSheets?: readonly string[]; unknownNodeFlags?: Record<string, number> } = {},
): PobTreeArtReport {
  const issues: PobTreeArtIssue[] = [];
  const art = graph.art;
  const counts = { sheets: 0, icons: 0, frames: 0, ascendancyPortraits: 0 };
  const base = { treeVersion: graph.version, runtimeVersion: graph.runtimeVersion };

  if (!art) {
    issues.push(
      issue(
        'BRIDGE_FIELD_MISSING',
        'error',
        'The tree export has no artwork manifest.',
        ['art'],
        `The Lua export did not emit "art"; check ${BRIDGE_FILE} against upstream PassiveTree.lua.`,
      ),
    );
    return { ...base, status: 'unsupported', counts, issues };
  }

  const sheetNames = Object.keys(art.sheets ?? {});
  counts.sheets = sheetNames.length;
  if (sheetNames.length === 0) {
    const legacy = art.legacyDdsSheets > 0;
    issues.push(
      issue(
        'UNSUPPORTED_ART_FORMAT',
        legacy ? 'info' : 'error',
        legacy
          ? `Tree ${graph.version} ships ${art.legacyDdsSheets} DDS texture sheets, which are not drawable; it renders with plain shapes.`
          : `Tree ${graph.version} has no spriteCoords sheets; upstream may have changed its artwork format.`,
        legacy ? [`ddsCoords x${art.legacyDdsSheets}`] : ['spriteCoords'],
        legacy
          ? 'Expected for trees before 1.0; no action needed.'
          : `Find the new artwork table in upstream src/TreeData/<ver>/tree.lua and PassiveTree.lua, export it in ${BRIDGE_FILE}, and allow its files in packages/core/src/pob/runtime-files.ts.`,
      ),
    );
    return { ...base, status: 'unsupported', counts, issues };
  }

  if (Object.keys(art.nodeOverlays).length === 0) {
    issues.push(
      issue(
        'BRIDGE_FIELD_MISSING',
        'warn',
        'The tree export has no default node frames (nodeOverlay).',
        ['nodeOverlay'],
        `Check how upstream PassiveTree.lua stores nodeOverlay and update ${BRIDGE_FILE}.`,
      ),
    );
  }

  if (options.presentSheets) {
    const present = new Set(options.presentSheets.map((s) => s.toLowerCase()));
    const missing = sheetNames.filter((s) => !present.has(s.toLowerCase()));
    if (missing.length > 0) {
      issues.push(
        issue(
          'MISSING_SHEET_FILE',
          'warn',
          `${missing.length} sheet file(s) referenced by spriteCoords are not on disk.`,
          missing,
          'Upstream added or renamed sheets: make sure packages/core/src/pob/runtime-files.ts (isPobTreeArtPath) keeps them, then re-pin the bundle with node scripts/sync-pob-fallback.mjs --tag <current tag>.',
        ),
      );
    }
  }

  const index = buildPobTreeSpriteIndex(art);
  const badIcons: string[] = [];
  const badFrames: string[] = [];
  for (const node of graph.nodes) {
    if (node.icon && index.has(node.icon)) counts.icons++;
    else if (needsIcon(node)) badIcons.push(`${node.id} ${node.name}: ${node.icon ?? '(no icon)'}`);
    if (node.frame && [node.frame.alloc, node.frame.path, node.frame.unalloc].every((k) => index.has(k))) {
      counts.frames++;
    } else if (needsFrame(node)) {
      badFrames.push(
        `${node.id} ${node.name}: ${node.frame ? `${node.frame.alloc}/${node.frame.path}/${node.frame.unalloc}` : '(no frame)'}`,
      );
    }
  }
  if (badIcons.length > 0) {
    issues.push(
      issue(
        'UNRESOLVED_NODE_ICON',
        'warn',
        `${badIcons.length} node icon(s) do not resolve to a sprite; those nodes render as plain shapes.`,
        badIcons,
        `Upstream changed node icon keys or sheets: compare node.icon with spriteCoords in tree.lua and the export in ${BRIDGE_FILE}.`,
      ),
    );
  }
  if (badFrames.length > 0) {
    issues.push(
      issue(
        'UNRESOLVED_NODE_FRAME',
        'warn',
        `${badFrames.length} node frame(s) do not resolve to a sprite; those nodes render as plain shapes.`,
        badFrames,
        `Upstream changed nodeOverlay keys or added a node type: check node.overlay / nodeOverlay in PassiveTree.lua and ${BRIDGE_FILE}.`,
      ),
    );
  }

  const badAsc: string[] = [];
  for (const bg of art.ascendancyBackgrounds) {
    if (index.has(bg.image)) counts.ascendancyPortraits++;
    else badAsc.push(`${bg.name}: ${bg.image}`);
  }
  if (badAsc.length > 0) {
    issues.push(
      issue(
        'UNRESOLVED_ASCENDANCY_ART',
        'warn',
        `${badAsc.length} ascendancy portrait(s) do not resolve to a sprite.`,
        badAsc,
        `Check classes[].ascendancies[].background.image in tree.lua against spriteCoords, and ${BRIDGE_FILE}.`,
      ),
    );
  }
  const withPortrait = new Set(art.ascendancyBackgrounds.map((b) => b.name));
  const noPortrait = graph.classes
    .flatMap((c) => c.ascendancies.map((a) => a.name))
    .filter((name) => !withPortrait.has(name));
  if (noPortrait.length > 0) {
    issues.push(
      issue(
        'MISSING_ASCENDANCY_ART',
        'warn',
        `${noPortrait.length} ascendancy(ies) have no portrait placement (e.g. a new ascendancy).`,
        noPortrait,
        `Check how upstream stores the new ascendancy's background and export it in ${BRIDGE_FILE}.`,
      ),
    );
  }

  const unknownFlags = Object.entries(options.unknownNodeFlags ?? graph.diagnostics?.nodeFlags ?? {}).filter(
    ([flag]) => !POB_KNOWN_NODE_FLAGS.includes(flag),
  );
  if (unknownFlags.length > 0) {
    issues.push(
      issue(
        'UNKNOWN_NODE_FLAG',
        'warn',
        `Upstream nodes use ${unknownFlags.length} flag(s) the export does not classify; they may be drawn or pathed wrongly.`,
        unknownFlags.map(([flag, n]) => `${flag} x${n}`),
        `Decide each flag's meaning (see upstream PassiveTree.lua), handle it in ${BRIDGE_FILE} and packages/core/src/pob/tree-graph.ts, then add it to POB_KNOWN_NODE_FLAGS.`,
      ),
    );
  }

  const rank = { error: 0, warn: 1, info: 2 } as const;
  issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
  const status = issues.some((i) => i.severity === 'error')
    ? 'unsupported'
    : issues.some((i) => i.severity === 'warn')
      ? 'degraded'
      : 'ok';
  return { ...base, status, counts, issues };
}

/**
 * Reduces a report to the compact summary carried in `PobRuntimeStatus.artReport`.
 *
 * @param report - Full report.
 * @returns Status, versions, and issue codes with counts.
 */
export function summarizePobTreeArtReport(report: PobTreeArtReport): PobTreeArtReportSummary {
  return {
    runtimeVersion: report.runtimeVersion,
    treeVersion: report.treeVersion,
    status: report.status,
    issues: report.issues.map((i) => ({ code: i.code, severity: i.severity, count: i.count })),
  };
}

/**
 * Renders a report as compact Markdown (for CI pull request bodies and logs).
 *
 * @param reports - One report per tree version.
 * @returns Markdown text.
 */
export function formatPobTreeArtReportMarkdown(reports: readonly PobTreeArtReport[]): string {
  const lines: string[] = ['| Tree | Status | Sheets | Icons | Frames | Portraits |', '| :--- | :--- | ---: | ---: | ---: | ---: |'];
  for (const r of reports) {
    lines.push(
      `| ${r.treeVersion} | ${r.status} | ${r.counts.sheets} | ${r.counts.icons} | ${r.counts.frames} | ${r.counts.ascendancyPortraits} |`,
    );
  }
  for (const r of reports) {
    for (const i of r.issues) {
      lines.push('', `**${r.treeVersion} · ${i.code}** (${i.severity}, ${i.count}): ${i.message}`, `Fix: ${i.fixHint}`);
      if (i.samples.length > 0) lines.push(...i.samples.map((s) => `- \`${s}\``));
    }
  }
  return lines.join('\n');
}
