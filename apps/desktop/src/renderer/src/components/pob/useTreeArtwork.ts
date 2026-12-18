import { useEffect, useMemo, useState } from 'react';
import {
  buildPobTreeSpriteIndex,
  pobAssetUrl,
  selectPobTreeArtSheets,
  type PobTreeGraph,
  type PobTreeSpriteRef,
} from '@poetoolkit/core';

/** A sprite ready to draw: its decoded sheet image and pixel rectangle. */
export interface LoadedTreeSprite {
  /** Decoded sheet image. */
  image: HTMLImageElement;
  /** Sheet and rectangle of the sprite. */
  ref: PobTreeSpriteRef;
}

/** Artwork state for a tree view (see {@link useTreeArtwork}). */
export interface TreeArtwork {
  /** `true` once the icon and frame sheets are decoded. */
  ready: boolean;
  /** Resolves a sprite key to a drawable sprite, or `null` (the caller draws a plain shape). */
  sprite: (key: string | undefined) => LoadedTreeSprite | null;
}

/**
 * Lazily loads the upstream WebP sheets a passive tree view needs (node icons, frames, and only the
 * selected ascendancy's portrait sheet; portrait sheets decode to 30–50 MB each) from
 * `pob-asset://<runtime>/<tree>/<sheet>.webp`. Sheets that fail to load are skipped, so the canvas
 * falls back to plain shapes per node instead of failing.
 *
 * @param graph - Exported passive tree graph (with its artwork manifest).
 * @param ascendancyName - The build's ascendancy, when one is chosen.
 * @returns Artwork state; images are released when the view unmounts.
 */
export function useTreeArtwork(graph: PobTreeGraph, ascendancyName?: string): TreeArtwork {
  const index = useMemo(() => buildPobTreeSpriteIndex(graph.art), [graph.art]);
  const sheets = useMemo(() => selectPobTreeArtSheets(graph, ascendancyName), [graph, ascendancyName]);
  const sourceKey = `${graph.runtimeVersion}|${graph.version}`;
  const [loaded, setLoaded] = useState<{ key: string; images: ReadonlyMap<string, HTMLImageElement> }>({
    key: sourceKey,
    images: new Map(),
  });

  useEffect(() => {
    let cancelled = false;
    const needed = new Set(sheets);
    // Drop images of another runtime/tree, and evict portrait sheets no longer needed.
    setLoaded((prev) => {
      if (prev.key !== sourceKey) {
        return { key: sourceKey, images: new Map() };
      }
      let pruned = false;
      for (const sheet of prev.images.keys()) {
        if (!needed.has(sheet)) {
          pruned = true;
          break;
        }
      }
      if (!pruned) return prev;
      const next = new Map<string, HTMLImageElement>();
      for (const [k, v] of prev.images) {
        if (needed.has(k)) next.set(k, v);
      }
      return { key: sourceKey, images: next };
    });

    const alreadyLoaded = loaded.key === sourceKey ? loaded.images : new Map<string, HTMLImageElement>();
    for (const sheet of sheets) {
      if (alreadyLoaded.has(sheet)) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = pobAssetUrl(graph.runtimeVersion, graph.version, sheet);
      img
        .decode()
        .then(() => {
          if (cancelled) return;
          setLoaded((prev) => {
            if (prev.key !== sourceKey || prev.images.has(sheet)) return prev;
            const images = new Map(prev.images);
            images.set(sheet, img);
            return { key: sourceKey, images };
          });
        })
        .catch(() => {
          // Missing or undecodable sheet: those nodes keep their plain-shape fallback.
        });
    }
    return () => {
      cancelled = true;
    };
    // `loaded` is read only to avoid re-decoding already-cached sheets on ascendancy switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph.runtimeVersion, graph.version, sheets, sourceKey]);

  return useMemo<TreeArtwork>(() => {
    const images = loaded.key === sourceKey ? loaded.images : new Map<string, HTMLImageElement>();
    return {
      // Allow per-node sprite rendering as sheets arrive so a single missing sheet never disables
      // artwork across the entire tree.
      ready: images.size > 0,
      sprite: (key) => {
        if (!key) return null;
        const ref = index.get(key);
        const image = ref ? images.get(ref.sheet) : undefined;
        return ref && image ? { image, ref } : null;
      },
    };
  }, [index, loaded, sourceKey]);
}
