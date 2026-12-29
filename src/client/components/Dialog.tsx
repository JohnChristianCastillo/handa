import { useEffect, useId, useRef, type ReactNode } from "react";
import { t } from "../i18n";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons shown at the bottom, e.g. cancel and confirm. */
  actions?: ReactNode;
  /**
   * Escape asks `onClose` instead of closing at once, so the owner can ask
   * first, e.g. when typed text is not saved yet.
   */
  guarded?: boolean;
  /** Two columns on wide screens. */
  wide?: boolean;
}

// Modal dialog built on the native <dialog> element (focus trap, Escape, backdrop).
// Keep it mounted and switch `open`: closing it returns focus to where it was.
export function Dialog({ open, onClose, title, children, actions, guarded = false, wide = false }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Whether the current press started on the backdrop. A text selection that
  // starts in the form and ends outside it also fires a click on the <dialog>.
  const pressOnBackdrop = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // React does not render the autofocus attribute, so the field asks for it this way.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={wide ? "hd-dialog hd-dialog--wide" : "hd-dialog"}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (guarded && event.target === event.currentTarget) {
          event.preventDefault();
          onClose();
        }
      }}
      onClose={(event) => {
        // A dialog opened from inside this one closes on its own.
        if (!open || event.target !== event.currentTarget) return;
        // Browsers close anyway on a second Escape: open it again and let the owner decide.
        if (guarded) event.currentTarget.showModal();
        onClose();
      }}
      onPointerDown={(event) => {
        pressOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the <dialog> element itself. Only
        // close when the press started there too.
        const fromBackdrop = pressOnBackdrop.current;
        pressOnBackdrop.current = false;
        if (fromBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="hd-dialog-inner">
        <header className="hd-dialog-header">
          <h2 id={titleId} className="hd-dialog-title">
            {title}
          </h2>
          <button type="button" className="hd-dialog-close" aria-label={t("dialog.close")} onClick={onClose}>
            ×
          </button>
        </header>
        {open ? <div className="hd-dialog-body">{children}</div> : null}
        {open && actions ? <footer className="hd-actions">{actions}</footer> : null}
      </div>
    </dialog>
  );
}
