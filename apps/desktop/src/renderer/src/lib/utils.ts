import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { ItemRarity } from '@poetoolkit/core';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function getRarityStyles(rarity: ItemRarity): {
  border: string;
  text: string;
  bg: string;
  badge: string;
} {
  switch (rarity) {
    case 'Unique':
      return {
        border: 'border-[#af6025]/60',
        text: 'text-[#e08b4c]',
        bg: 'bg-[#af6025]/15',
        badge: 'bg-[#af6025]/25 text-[#f0a56b] border-[#af6025]/50',
      };
    case 'Rare':
      return {
        border: 'border-amber-400/50',
        text: 'text-[#f6e07a]',
        bg: 'bg-amber-500/12',
        badge: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
      };
    case 'Magic':
      return {
        border: 'border-indigo-400/50',
        text: 'text-[#9ea3ff]',
        bg: 'bg-indigo-500/15',
        badge: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
      };
    case 'Currency':
      return {
        border: 'border-[#aa9e82]/55',
        text: 'text-[#d8ccb0]',
        bg: 'bg-[#aa9e82]/15',
        badge: 'bg-[#aa9e82]/20 text-[#e4dac2] border-[#aa9e82]/40',
      };
    case 'Gem':
      return {
        border: 'border-teal-400/50',
        text: 'text-teal-300',
        bg: 'bg-teal-500/15',
        badge: 'bg-teal-500/20 text-teal-200 border-teal-400/40',
      };
    default:
      return {
        border: 'border-zinc-700',
        text: 'text-zinc-200',
        bg: 'bg-zinc-800/40',
        badge: 'bg-zinc-800 text-zinc-300 border-zinc-700',
      };
  }
}

export function formatRelativeTime(isoString: string): string {
  if (!isoString) return '—';
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}
