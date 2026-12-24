import type { BlockId, OverviewBlock } from "../api/types";
import { DEFAULT_OVERVIEW } from "./settings";

/** Every known block exactly once, whatever an older or newer version saved. */
export function tidyOverview(blocks: OverviewBlock[]): OverviewBlock[] {
  const known = new Set(DEFAULT_OVERVIEW.map((b) => b.id));
  const seen = new Set<BlockId>();
  const kept = blocks.filter((b) => known.has(b.id) && !seen.has(b.id) && seen.add(b.id));
  return [...kept, ...DEFAULT_OVERVIEW.filter((b) => !seen.has(b.id))];
}

/** Puts a block where another one is; the ones in between close up. */
export function moveBlock(blocks: OverviewBlock[], id: BlockId, onto: BlockId): OverviewBlock[] {
  const from = blocks.findIndex((b) => b.id === id);
  const to = blocks.findIndex((b) => b.id === onto);
  if (from < 0 || to < 0 || from === to) return blocks;
  const next = [...blocks];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
