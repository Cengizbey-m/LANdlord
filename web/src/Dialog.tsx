import { type ReactNode, useEffect, useRef } from "react";

type Props = { title: string; className?: string; onClose: () => void; children: ReactNode };

/** The browser's own modal: it keeps the focus inside and closes on Escape. */
export function Dialog({ title, className, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className={className} onClose={onClose} aria-label={title}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
