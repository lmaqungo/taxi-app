import { useEffect, useId, useRef, type ReactNode } from 'react';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A native modal <dialog> in the neobrutalist style: focus is trapped and Escape closes
 * it. `pointer-events-auto` because dialogs render inside the map overlay, which lets
 * clicks through. The body goes in `children`.
 */
export function Dialog({ title, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="pointer-events-auto m-auto w-[min(26rem,calc(100vw-1.5rem))] border-[3px] border-flag-black bg-flag-white p-0 text-flag-black shadow-[8px_8px_0_0_var(--color-flag-black)] backdrop:bg-flag-black/50"
    >
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-2xl font-black">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="grid size-10 shrink-0 place-items-center border-2 border-flag-black text-xl font-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
