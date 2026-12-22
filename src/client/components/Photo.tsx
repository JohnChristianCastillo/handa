import { useEffect, useRef, type ReactNode } from "react";
import { t } from "../i18n";
import { PHOTO_ACCEPT } from "../lib/photo";

interface PhotoButtonProps {
  className: string;
  label: string;
  /** True while this button's upload runs: it says "Uploading…". */
  uploading?: boolean;
  disabled?: boolean;
  onFile: (file: File) => void;
}

/**
 * A button that opens the phone's camera or gallery (or the file picker).
 * The file input itself stays hidden; it has no `capture`, which would force the camera.
 */
export function PhotoButton({ className, label, uploading = false, disabled = false, onFile }: PhotoButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled || uploading} onClick={() => input.current?.click()}>
        {uploading ? t("photo.uploading") : label}
      </button>
      <input
        ref={input}
        type="file"
        accept={PHOTO_ACCEPT}
        hidden
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared, so choosing the same file again still counts as a change.
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

/** The history entry of an open photo, so the phone's back button closes it. */
const HISTORY_MARK = "handaPhoto";

function photoEntryIsCurrent(): boolean {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null && HISTORY_MARK in state;
}

interface PhotoViewProps {
  /** The photo to show large, or null when closed. */
  photo: { src: string; name: string } | null;
  /** Called once the view is closed and its history entry is gone. */
  onClosed: () => void;
  /** Shown under the name, e.g. "Change photo" and "Remove photo". */
  actions?: ReactNode;
  /** An error from those actions. */
  error?: string | null;
}

/**
 * The photo large and uncropped over the page, with the dish name under it.
 * Closes with the close button, a tap outside, Escape and the phone's back
 * button; focus then returns to whatever opened it. Keep it mounted.
 */
export function PhotoView({ photo, onClosed, actions, error }: PhotoViewProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pressOnBackdrop = useRef(false);
  // Set by the first close request, so Escape (cancel, then close) goes back only once.
  const closing = useRef(false);
  const open = photo !== null;
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      closing.current = false;
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      dialog.querySelector<HTMLElement>(".hd-photo-close")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      // Closed from outside (the photo was removed): its history entry goes too.
      if (!closing.current && photoEntryIsCurrent()) window.history.back();
      if (opener.current?.isConnected) opener.current.focus();
      opener.current = null;
    }
  }, [open]);

  // Opening adds a history entry; going back (the phone's back button) closes the photo.
  useEffect(() => {
    if (!open) return;
    // Checked first, so a second run of this effect (development) adds no second entry.
    if (!photoEntryIsCurrent()) {
      const state: unknown = window.history.state;
      window.history.pushState({ ...(typeof state === "object" ? state : {}), [HISTORY_MARK]: true }, "");
    }
    const onPop = () => onClosedRef.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open]);

  /** Closes by going back, so the photo's history entry does not stay behind. */
  function close() {
    if (closing.current) return;
    closing.current = true;
    if (photoEntryIsCurrent()) window.history.back();
    else onClosed();
  }

  return (
    <dialog
      ref={ref}
      className="hd-photo-view"
      aria-label={photo?.name}
      onCancel={(event) => {
        // Escape: close the same way as the button, through history.
        event.preventDefault();
        close();
      }}
      onClose={(event) => {
        // Closed by the browser itself; close the same way as the button.
        if (open && event.target === event.currentTarget) close();
      }}
      onPointerDown={(event) => {
        pressOnBackdrop.current = event.target instanceof Element && event.target.hasAttribute("data-backdrop");
      }}
      onClick={(event) => {
        // A tap on the empty space around the photo closes it, if the press started there too.
        const fromBackdrop = pressOnBackdrop.current;
        pressOnBackdrop.current = false;
        if (fromBackdrop && event.target instanceof Element && event.target.hasAttribute("data-backdrop")) close();
      }}
      data-backdrop
    >
      {photo ? (
        <div className="hd-photo-stage" data-backdrop>
          <div className="hd-photo-bar" data-backdrop>
            <button type="button" className="hd-photo-close" aria-label={t("dialog.close")} onClick={close}>
              ×
            </button>
          </div>
          <figure className={actions ? "hd-photo-figure hd-photo-figure--actions" : "hd-photo-figure"} data-backdrop>
            <img className="hd-photo-large" src={photo.src} alt="" />
            <figcaption className="hd-photo-name">{photo.name}</figcaption>
            {error ? (
              <p className="hd-photo-error" role="alert">
                {error}
              </p>
            ) : null}
            {actions ? (
              <div className="hd-photo-actions" data-backdrop>
                {actions}
              </div>
            ) : null}
          </figure>
        </div>
      ) : null}
    </dialog>
  );
}
