"use client";

import { useEffect, useState } from "react";

/** 編集画面が1列になる幅（`write.css` の 60rem と同じ）。 */
export const WRITE_NARROW_QUERY = "(max-width: 59.99rem)";

/** 狭い画面か。最初の描画は広い画面として、描かれてから合わせる（サーバーの描画と同じ形にするため）。 */
export function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(WRITE_NARROW_QUERY);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}
