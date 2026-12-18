/**
 * Shared formatting helpers for Path of Building (PoE 2) numbers, signed deltas,
 * and upgrade-direction CSS tones.
 *
 * @module
 */

import type { ItemRarity } from '@poetoolkit/core';

/** Normalizes arbitrary PoB rarity strings to PoEToolkit's {@link ItemRarity} union. */
export function toItemRarity(rarity: string | undefined): ItemRarity {
  switch ((rarity ?? '').trim().toLowerCase()) {
    case 'normal':
      return 'Normal';
    case 'magic':
      return 'Magic';
    case 'rare':
      return 'Rare';
    case 'unique':
    case 'relic':
      return 'Unique';
    case 'currency':
      return 'Currency';
    case 'gem':
      return 'Gem';
    case 'quest':
      return 'Quest';
    default:
      return 'Unknown';
  }
}

/** Formats large DPS / EHP numbers compactly (e.g. `14.2k`, `1.35M`). */
export function formatPobNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(decimals)}k`;
  if (abs >= 1_000) return Math.round(value).toLocaleString();
  return Number.isInteger(value) ? String(value) : value.toFixed(decimals);
}

/** Formats a signed numeric delta (`+1.2k`, `-45`, `0`). */
export function formatSignedDelta(value: number, suffix = ''): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) return `0${suffix}`;
  const sign = value > 0 ? '+' : '';
  return `${sign}${formatPobNumber(value)}${suffix}`;
}

/** Formats a signed percentage delta (`+12.4%`, `-3.1%`). */
export function formatSignedPct(pct: number): string {
  if (!Number.isFinite(pct) || Math.abs(pct) < 0.05) return '0%';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

/** Returns a Tailwind text color class for a positive/negative/neutral stat delta. */
export function deltaToneClass(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) return 'text-zinc-400';
  return value > 0 ? 'text-emerald-300' : 'text-red-300';
}
