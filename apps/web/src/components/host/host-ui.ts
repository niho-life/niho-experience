/**
 * Host console styles (#86). Same tokens as the traveler site (globals.css,
 * docs/design-system.md §2–3) without its English presentation components.
 */
export type HostButtonVariant = "primary" | "secondary";

const BUTTON_BASE = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-action   transition-colors";
const BUTTON_VARIANTS: Record<HostButtonVariant, string> = {
  // Leaf ground with ink text (10.4:1), one per screen.
  primary: "bg-leaf text-ink hover:bg-leaf-hover",
  secondary: "border-[1.5px] border-ink bg-transparent text-ink hover:bg-sand",
};

export function hostButtonClass(variant: HostButtonVariant = "primary", extra = ""): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${extra}`.trim();
}

/**
 * The console's denser buttons (mock v2 of the provider workspace): 38px, 30px inside
 * rows, 48px for a form's one action. In the host screens (`data-host-ui`, #836) both are 44px, the smallest pressable size; admin keeps its own. `ghost` is text only. hostButtonClass stays for
 * the full-page states (sign-in, errors).
 */
export type HostConsoleButtonVariant = HostButtonVariant | "ghost";

const CONSOLE_BUTTON_BASE = "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border   transition-colors";
const CONSOLE_BUTTON_SIZES = { lg: "h-12 px-6 text-meta", md: "h-[38px] px-4 text-meta [[data-host-ui]_&]:h-11", sm: "h-[30px] px-3 text-meta [[data-host-ui]_&]:h-11 [[data-host-ui]_&]:px-4" } as const;
const CONSOLE_BUTTON_VARIANTS: Record<HostConsoleButtonVariant, string> = {
  primary: "border-transparent bg-leaf text-ink hover:bg-leaf-hover",
  secondary: "border-line-strong bg-canvas text-ink hover:bg-sand",
  ghost: "border-transparent text-ink hover:bg-sand hover:text-ink",
};

export function consoleButtonClass(variant: HostConsoleButtonVariant = "secondary", size: keyof typeof CONSOLE_BUTTON_SIZES = "md", extra = ""): string {
  return `${CONSOLE_BUTTON_BASE} ${CONSOLE_BUTTON_SIZES[size]} ${CONSOLE_BUTTON_VARIANTS[variant]} ${extra}`.trim();
}

/**
 * The buttons of the airy host screens (#836/#837). `primary` is leaf and 48px, one per screen; `outline` is an ink hairline
 * (48px, or 44px small); `link` is an underlined word (44px). The type is always the 操作 role (text-action).
 */
export type HostActionVariant = "primary" | "outline" | "link";

const ACTION_BASE = "text-action inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap transition-colors";
const ACTION_VARIANTS: Record<HostActionVariant, { regular: string; small: string }> = {
  primary: { regular: "h-12 rounded-full bg-leaf px-7 text-ink hover:bg-leaf-hover", small: "h-12 rounded-full bg-leaf px-7 text-ink hover:bg-leaf-hover" },
  outline: { regular: "h-12 rounded-full border border-ink bg-canvas px-7 text-ink hover:bg-sand", small: "h-11 rounded-full border border-ink bg-canvas px-5 text-ink hover:bg-sand" },
  link: { regular: "min-h-11 text-ink underline decoration-1 underline-offset-4 hover:text-moss", small: "min-h-11 text-ink underline decoration-1 underline-offset-4 hover:text-moss" },
};

export function hostActionClass(variant: HostActionVariant = "outline", options: { small?: boolean; extra?: string } = {}): string {
  const { regular, small } = ACTION_VARIANTS[variant];
  return `${ACTION_BASE} ${options.small ? small : regular} ${options.extra ?? ""}`.trim();
}

/** Headings in Japanese read better in the UI face than in the Latin display serif. */
export const HOST_HEADING = "font-sans";

/** One white panel per section: 16px corners, a hairline, no shadow. */
export const HOST_SURFACE = "rounded-2xl border border-line bg-canvas";

/** A row of a panel's list (ホーム, mock v2 `.row`), its bold title and its muted second line. */
export const LIST_ROW = "flex min-h-[52px] items-center gap-3 px-3.5 py-3 md:px-4";
export const LIST_ROW_TITLE = "text-meta   [overflow-wrap:anywhere]";
export const LIST_ROW_DETAIL = "text-meta  text-muted";

/** The page while the browser refreshes the session (no frame around it yet). */
export const HOST_PAGE = "mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8";
