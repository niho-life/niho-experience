"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The account's photo (#859). A photo that cannot be read (an expired signed URL, a removed image, no network) shows `fallback` (the
 * initial or the person's glyph) instead of a broken-image mark. `referrerPolicy="no-referrer"`: NIHO's image host is not told which page asked.
 */
export function AccountPhoto({ src, className, fallback }: { src: string; className: string; fallback: ReactNode }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  // An image that failed before this component hydrated never fires `onError` again: read its state once mounted.
  useEffect(() => {
    const element = image.current;
    if (element && element.complete && element.naturalWidth === 0) setFailedSrc(src);
  }, [src]);
  if (failedSrc === src) return <>{fallback}</>;
  // A remote NIHO profile photo; next/image would need every NIHO image host configured at build time.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} className={`shrink-0 rounded-full object-cover ${className}`} />;
}
