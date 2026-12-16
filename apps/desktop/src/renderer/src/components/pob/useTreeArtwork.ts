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
    // Drop images of another runtime/tree; keep already-decoded sheets of this one.
    setLoaded((prev) => (prev.key === sourceKey ? prev : { key: sourceKey, images: new Map() }));
    for (const sheet of sheets) {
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
  }, [graph.runtimeVersion, graph.version, sheets, sourceKey]);

  // Icons and frames only; the portrait sheet may still be loading without blocking `ready`.
  const baseSheets = useMemo(() => selectPobTreeArtSheets(graph), [graph]);

  return useMemo<TreeArtwork>(() => {
    const images = loaded.key === sourceKey ? loaded.images : new Map<string, HTMLImageElement>();
    return {
      ready: baseSheets.length > 0 && baseSheets.every((s) => images.has(s)),
      sprite: (key) => {
        if (!key) return null;
        const ref = index.get(key);
        const image = ref ? images.get(ref.sheet) : undefined;
        return ref && image ? { image, ref } : null;
      },
    };
  }, [baseSheets, index, loaded, sourceKey]);
}
