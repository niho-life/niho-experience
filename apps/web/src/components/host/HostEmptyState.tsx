import type { ReactNode } from "react";

/** Nothing here yet (#837): no frame, centered; a photo, the title, one sentence and one action at most. */
export function HostEmptyState({ title, text, photo, action }: { title: string; text?: string; photo?: { src: string; alt: string }; action?: ReactNode }) {
  return (
    <div data-host-empty-state className="mx-auto flex max-w-[480px] flex-col items-center gap-3 px-4 py-12 text-center md:py-16">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- a fixed local photo, sized by the frame
        <img src={photo.src} alt={photo.alt} className="mb-3 h-40 w-full max-w-[320px] rounded-3xl object-cover" />
      ) : null}
      <h2 className="text-title">{title}</h2>
      {text ? <p className="text-body text-muted">{text}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
