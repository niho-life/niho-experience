"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** The first source that has not failed, or null when all have: what `AccountPhoto` shows next. */
export function photoToShow(sources: readonly string[], failed: readonly string[]): string | null {
  return sources.find((source) => !failed.includes(source)) ?? null;
}

/**
 * The account's photo (#859). Each source is tried in turn (NIHO's photo, then the person's own profile photo behind it); a photo that cannot be
 * read (an expired signed URL, a removed image, no network), at first or after the page is open, gives way to the next, and the last to
 * `fallback` (the initial or the person's glyph) instead of a broken-image mark. `referrerPolicy="no-referrer"`: an image host is not told which page asked.
 */
export function AccountPhoto({ sources, className, fallback }: { sources: readonly string[]; className: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const image = useRef<HTMLImageElement>(null);
  const src = photoToShow(sources, failed);
  // An image that failed before this component hydrated never fires `onError` again: read its state once mounted.
  useEffect(() => {
    const element = image.current;
    if (src && element && element.complete && element.naturalWidth === 0) setFailed((list) => (list.includes(src) ? list : [...list, src]));
  }, [src]);
  if (!src) return <>{fallback}</>;
  // A remote NIHO profile photo; next/image would need every NIHO image host configured at build time.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} key={src} src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed((list) => (list.includes(src) ? list : [...list, src]))} className={`shrink-0 rounded-full object-cover ${className}`} />;
}
