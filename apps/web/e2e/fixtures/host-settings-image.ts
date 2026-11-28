import { createElement, type ComponentProps } from "react";

/** The synthetic browser harness renders the same image without Next's loader. */
export default function HostSettingsImage({ src, alt, width, height, className }: ComponentProps<"img">) {
  return createElement("img", { src, alt, width, height, className });
}
