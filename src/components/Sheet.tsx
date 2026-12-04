import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

interface SheetProps {
  title: string;
  onClose(): void;
  children: ReactNode;
  /** Actions that stay visible below the scrolling content. */
  footer?: ReactNode;
}

/** A bottom sheet built on <dialog>, so focus trapping and Escape come for free. */
export function Sheet({ title, onClose, children, footer }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // Closing through the dialog fires its `close` event, which hands focus back
  // to whatever opened the sheet before `onClose` unmounts it.
  const dismiss = () => ref.current?.close();

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click that lands on the dialog itself is a click on the backdrop.
        if (event.target === ref.current) dismiss();
      }}
    >
      <header className="sheet-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={dismiss}>
          <X size={22} aria-hidden="true" />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
      {footer && <div className="sheet-foot">{footer}</div>}
    </dialog>
  );
}
