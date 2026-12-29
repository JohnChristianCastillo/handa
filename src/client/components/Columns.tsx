import type { ReactNode } from "react";
import { useWide } from "../lib/useWide";

interface ColumnsProps {
  /** The cards from top to bottom, as on a phone. Falsy ones are left out. */
  cards: readonly ReactNode[];
  /** Which cards go in the right column; the order inside a column stays. */
  right: (index: number) => boolean;
  /** One column at every width. */
  single?: boolean;
}

/**
 * Cards in two columns on wide screens, in one on phones. The columns are real
 * elements, so keyboard and screen reader follow what the eye sees.
 */
export function Columns({ cards, right, single = false }: ColumnsProps) {
  const wide = useWide();
  if (single || !wide) return <div className="hd-courses">{cards}</div>;
  return (
    <div className="hd-courses hd-columns">
      <div>{cards.filter((_, index) => !right(index))}</div>
      <div>{cards.filter((_, index) => right(index))}</div>
    </div>
  );
}
