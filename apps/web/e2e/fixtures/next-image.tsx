import type { ComponentProps } from "react";

/** Vite's component harness does not run Next's image optimizer. */
export default function TestImage(props: ComponentProps<"img">) {
  return <img {...props} />;
}
