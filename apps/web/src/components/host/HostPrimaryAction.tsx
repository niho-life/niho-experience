import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { hostActionClass, type HostActionVariant } from "./host-ui";

type Common = { variant?: HostActionVariant; small?: boolean; className?: string; children: ReactNode };

/**
 * A button of the airy host screens (#837). With `href` it is a link, otherwise a `<button>` (type "button" unless given).
 * `variant` defaults to `primary`: keep it to one per screen, the rest `outline` or `link`.
 */
export function HostPrimaryAction(props: Common & ({ href: string } & { onClick?: undefined } | ({ href?: undefined } & Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type" | "disabled" | "aria-label" | "aria-busy">))) {
  const { variant = "primary", small, className, children } = props;
  const classes = hostActionClass(variant, { small, extra: className });
  if (props.href !== undefined) return <Link href={props.href} className={classes}>{children}</Link>;
  const { onClick, type = "button", disabled } = props;
  return <button type={type} onClick={onClick} disabled={disabled} aria-label={props["aria-label"]} aria-busy={props["aria-busy"]} className={`${classes} disabled:opacity-55`}>{children}</button>;
}
