import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/** A row as it was when the drag began, in page coordinates. */
interface Row {
  id: string;
  top: number;
  height: number;
}

interface Start {
  id: string;
  pointerId: number;
  from: number;
  pageY: number;
  rows: Row[];
}

export interface DragState {
  id: string;
  /** How far the dragged row has moved from its place, in pixels. */
  dy: number;
  /** Where the row lands among the others: its index in the new order. */
  to: number;
}

const EDGE_PX = 70;
const SCROLL_STEP_PX = 12;

/** Where a dragged row ends up among the others, from where its centre is now. */
function targetIndex(start: Start, dy: number): number {
  const row = start.rows[start.from]!;
  const centre = row.top + row.height / 2 + dy;
  return start.rows.filter((other) => other.id !== start.id && other.top + other.height / 2 < centre).length;
}

/**
 * The drop line sits above the row the dragged one lands before, or below the
 * last row when it lands at the end. Null when it stays where it was.
 */
export function dropLine(ids: readonly string[], drag: DragState | null): { id: string; after: boolean } | null {
  if (!drag || ids.indexOf(drag.id) === drag.to) return null;
  const others = ids.filter((id) => id !== drag.id);
  const before = others[drag.to];
  if (before) return { id: before, after: false };
  const last = others[others.length - 1];
  return last ? { id: last, after: true } : null;
}

/**
 * Dragging rows of a list into a new order by their handle, with mouse or
 * touch. Only the handle starts a drag (it has `touch-action: none`), so
 * swiping anywhere else still scrolls the page. Rows carry `data-order-id`.
 * The page scrolls while the pointer is near the top or bottom edge.
 */
export function useDragOrder(ids: readonly string[], onDrop: (from: number, to: number) => void) {
  const listRef = useRef<HTMLUListElement>(null);
  const start = useRef<Start | null>(null);
  const clientY = useRef(0);
  const dropRef = useRef(onDrop);
  const [drag, setDrag] = useState<DragState | null>(null);

  useEffect(() => {
    dropRef.current = onDrop;
  }, [onDrop]);

  function update() {
    const current = start.current;
    if (!current) return;
    const dy = clientY.current + window.scrollY - current.pageY;
    setDrag({ id: current.id, dy, to: targetIndex(current, dy) });
  }

  function finish(commit: boolean) {
    const current = start.current;
    start.current = null;
    setDrag(null);
    if (!current || !commit) return;
    const to = targetIndex(current, clientY.current + window.scrollY - current.pageY);
    if (to !== current.from) dropRef.current(current.from, to);
  }

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    // While a touch drag runs, the page must not scroll under the finger.
    const onTouchMove = (event: TouchEvent) => event.preventDefault();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(false);
    };
    let frame = 0;
    const step = () => {
      const y = clientY.current;
      const dy = y < EDGE_PX ? -SCROLL_STEP_PX : y > window.innerHeight - EDGE_PX ? SCROLL_STEP_PX : 0;
      if (dy !== 0) {
        window.scrollBy(0, dy);
        update();
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging]);

  function handleProps(id: string) {
    return {
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (start.current || (event.pointerType === "mouse" && event.button !== 0)) return;
        const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-order-id]") ?? []).map(
          (row): Row => {
            const rect = row.getBoundingClientRect();
            return { id: row.dataset["orderId"] ?? "", top: rect.top + window.scrollY, height: rect.height };
          },
        );
        const from = rows.findIndex((row) => row.id === id);
        if (from < 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        clientY.current = event.clientY;
        start.current = { id, pointerId: event.pointerId, from, pageY: event.clientY + window.scrollY, rows };
        setDrag({ id, dy: 0, to: from });
      },
      onPointerMove(event: ReactPointerEvent<HTMLElement>) {
        if (start.current?.pointerId !== event.pointerId) return;
        clientY.current = event.clientY;
        update();
      },
      onPointerUp(event: ReactPointerEvent<HTMLElement>) {
        if (start.current?.pointerId === event.pointerId) finish(true);
      },
      onPointerCancel(event: ReactPointerEvent<HTMLElement>) {
        if (start.current?.pointerId === event.pointerId) finish(false);
      },
    };
  }

  return { listRef, drag, line: dropLine(ids, drag), handleProps };
}

/** Three short lines in the muted ink: the drag handle. */
export function HandleIcon() {
  return (
    <svg viewBox="0 0 18 14" width="18" height="14" aria-hidden="true" focusable="false">
      {[1.5, 7, 12.5].map((y) => (
        <line key={y} x1="1.5" x2="16.5" y1={y} y2={y} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      ))}
    </svg>
  );
}
