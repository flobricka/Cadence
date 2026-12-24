import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import type { BlockId, OverviewBlock } from "../api/types";
import { ChevronDown, ChevronUp, GripIcon } from "../layout/icons";
import { easeOut, movesOnRequest } from "../lib/motion";
import { moveBlock, tidyOverview } from "../lib/overview";
import { DEFAULT_OVERVIEW, useSettings } from "../lib/settings";
import { Choice } from "./Choice";

const NAMES: Record<BlockId, string> = {
  week: "This week",
  twelve: "Twelve weeks",
  goals: "Race goals",
  latest: "Latest activities",
  beats: "Ground per heartbeat",
  archive: "Every year",
};

const WIDTHS = [
  { value: "half", label: "Half" },
  { value: "wide", label: "Wide" },
] as const;

interface OverviewGridProps {
  /** Null for a block with nothing to show yet. */
  blocks: Record<BlockId, ReactNode>;
  onError: (message: string) => void;
}

/** The overview below the track: blocks in the order and width the person chose. */
export function OverviewGrid({ blocks, onError }: OverviewGridProps) {
  const { settings, save } = useSettings();
  const saved = tidyOverview(settings.interface.overview);
  const [draft, setDraft] = useState<OverviewBlock[] | null>(null);
  const [drag, setDrag] = useState<{ id: BlockId; x: number; y: number; width: number } | null>(null);
  const over = useRef<BlockId | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const rects = useRef(new Map<string, DOMRect>());

  const editing = draft != null;
  const layout = draft ?? saved;
  const shown = layout.filter((b) => !b.hidden && (editing || blocks[b.id] != null));
  const hidden = layout.filter((b) => b.hidden);
  const order = shown.map((b) => `${b.id}${b.wide}`).join();

  // Blocks glide from where they were to where they now belong.
  useLayoutEffect(() => {
    const next = new Map<string, DOMRect>();
    grid.current?.querySelectorAll<HTMLElement>("[data-block]").forEach((el) => {
      const id = el.dataset.block!;
      const now = el.getBoundingClientRect();
      const before = rects.current.get(id);
      next.set(id, now);
      if (!editing || !before || !movesOnRequest()) return;
      const dx = before.left - now.left;
      const dy = before.top - now.top;
      if (!dx && !dy) return;
      const frames = Array.from({ length: 13 }, (_, i) => 1 - easeOut(i / 12));
      el.animate?.({ transform: frames.map((k) => `translate(${dx * k}px, ${dy * k}px)`) }, { duration: 280 });
    });
    rects.current = next;
  }, [order, editing]);

  /** Measured just before a change, so scrolling in between does not count as movement. */
  function change(next: OverviewBlock[]) {
    grid.current?.querySelectorAll<HTMLElement>("[data-block]").forEach((el) => {
      rects.current.set(el.dataset.block!, el.getBoundingClientRect());
    });
    setDraft(next);
  }

  const patch = (id: BlockId, part: Partial<OverviewBlock>) =>
    change(layout.map((b) => (b.id === id ? { ...b, ...part } : b)));

  function step(id: BlockId, by: -1 | 1) {
    const at = shown.findIndex((b) => b.id === id);
    const other = shown[at + by];
    if (other) change(moveBlock(layout, id, other.id));
  }

  const grab = (id: BlockId) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      over.current = id;
      const box = e.currentTarget.closest<HTMLElement>("[data-block]")!.getBoundingClientRect();
      setDrag({ id, x: e.clientX, y: e.clientY, width: Math.min(box.width, 420) });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (drag?.id !== id) return;
      setDrag({ ...drag, x: e.clientX, y: e.clientY });
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-block]");
      const target = under?.dataset.block as BlockId | undefined;
      // Once per block entered: blocks of different widths would otherwise trade places for ever.
      if (!target || target === over.current) return;
      over.current = target;
      if (target !== id) change(moveBlock(layout, id, target));
    },
    onPointerUp: () => setDrag(null),
    onPointerCancel: () => setDrag(null),
  });

  function finish() {
    const next = draft;
    setDraft(null);
    if (!next || JSON.stringify(next) === JSON.stringify(saved)) return;
    save({ interface: { overview: next } }).catch((err: unknown) => {
      onError(err instanceof Error ? err.message : "Could not save the layout. The old one is back.");
    });
  }

  return (
    <div className="overview" data-editing={editing}>
      {editing ? (
        <div className="arrange-bar">
          <p>
            <strong>Arrange your overview.</strong> Drag blocks by their dots, or use the arrows.
          </p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => change(DEFAULT_OVERVIEW)}>
              Reset
            </button>
            <button type="button" className="btn" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={finish}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="linkish arrange" onClick={() => setDraft(saved)}>
          Arrange
        </button>
      )}
      <div className="overview-grid" ref={grid}>
        {shown.map((b, i) => (
          <section
            key={b.id}
            className="block"
            aria-label={NAMES[b.id]}
            data-block={b.id}
            data-wide={b.wide}
            data-held={drag?.id === b.id}
          >
            {editing ? (
              <div className="block-tools">
                <button type="button" className="icon-btn grip" aria-label={`Drag ${NAMES[b.id]}`} {...grab(b.id)}>
                  <GripIcon />
                </button>
                <strong>{NAMES[b.id]}</strong>
                <button type="button" className="icon-btn" aria-label={`Move ${NAMES[b.id]} up`} disabled={i === 0} onClick={() => step(b.id, -1)}>
                  <ChevronUp />
                </button>
                <button type="button" className="icon-btn" aria-label={`Move ${NAMES[b.id]} down`} disabled={i === shown.length - 1} onClick={() => step(b.id, 1)}>
                  <ChevronDown />
                </button>
                <span className="block-width">
                  <Choice
                    label={`Width of ${NAMES[b.id]}`}
                    options={WIDTHS}
                    value={b.wide ? "wide" : "half"}
                    onChange={(v) => patch(b.id, { wide: v === "wide" })}
                  />
                </span>
                <button type="button" className="btn" onClick={() => patch(b.id, { hidden: true })}>
                  Hide
                </button>
              </div>
            ) : null}
            <div className="block-body" inert={editing}>
              {blocks[b.id] ?? <p className="soft">Nothing to show here yet.</p>}
            </div>
          </section>
        ))}
      </div>
      {editing && hidden.length ? (
        <div className="hidden-blocks">
          <strong>Hidden</strong>
          {hidden.map((b) => (
            <button key={b.id} type="button" className="btn" onClick={() => patch(b.id, { hidden: false })}>
              Show {NAMES[b.id].toLowerCase()}
            </button>
          ))}
        </div>
      ) : null}
      {drag ? (
        <div className="block-ghost" aria-hidden="true" style={{ left: drag.x, top: drag.y, width: drag.width }}>
          <GripIcon />
          {NAMES[drag.id]}
        </div>
      ) : null}
    </div>
  );
}
