import type { ReactNode } from "react";
import { t } from "../i18n";
import { Dialog } from "./Dialog";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  /** Defaults to "Cancel". */
  cancelLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}

export function ConfirmDialog({ open, title, confirmLabel, danger, busy, cancelLabel, onConfirm, onClose, children }: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      actions={
        <>
          <button type="button" className={danger ? "hd-btn hd-btn--danger" : "hd-btn hd-btn--primary"} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
          <button type="button" className="hd-btn hd-btn--quiet" onClick={onClose}>
            {cancelLabel ?? t("common.cancel")}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
