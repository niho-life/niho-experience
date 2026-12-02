import type { ReactNode } from "react";

/** Filled 20px icons for the host console (menu and small actions). Always decorative: the words sit next to them. */
const PATHS = {
  home: <path d="M10 2.4 2.4 8.9V17a1.1 1.1 0 0 0 1.1 1.1H8v-5.2h4v5.2h4.5A1.1 1.1 0 0 0 17.6 17V8.9z" />,
  experiences: (
    <>
      <rect x="2.5" y="2.5" width="6.4" height="6.4" rx="1.8" />
      <rect x="11.1" y="2.5" width="6.4" height="6.4" rx="1.8" />
      <rect x="2.5" y="11.1" width="6.4" height="6.4" rx="1.8" />
      <rect x="11.1" y="11.1" width="6.4" height="6.4" rx="1.8" />
    </>
  ),
  bookings: <path d="M6 2a1 1 0 0 1 1 1v1h6V3a1 1 0 1 1 2 0v1h.5A2.5 2.5 0 0 1 18 6.5V8H2V6.5A2.5 2.5 0 0 1 4.5 4H5V3a1 1 0 0 1 1-1zM2 9.5h16v6a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 2 15.5z" />,
  calendar: <path d="M5 2a1 1 0 0 1 1 1v1h8V3a1 1 0 1 1 2 0v1h1a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h1V3a1 1 0 0 1 1-1zM3 9v8h14V9zm3 2h3v3H6z" />,
  messages: <path d="M3 2.5A2.5 2.5 0 0 1 5.5 0h9A2.5 2.5 0 0 1 17 2.5v6a2.5 2.5 0 0 1-2.5 2.5H8l-5 3V2.5zm3 3a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2zm0-3a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2zM5 13h9.5A2.5 2.5 0 0 1 17 15.5V19l-4-2.5H6A2.5 2.5 0 0 1 3.5 14H5v-1z" />,
  sales: (
    <>
      <rect x="2.5" y="10" width="3.8" height="7.5" rx="1.2" />
      <rect x="8.1" y="6" width="3.8" height="11.5" rx="1.2" />
      <rect x="13.7" y="2.5" width="3.8" height="15" rx="1.2" />
    </>
  ),
  article: <path d="M4 2h8.5L17 6.5V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7.5 2H4v13h11V7.5h-3.5zM6 10h7v2H6zm0 4h7v2H6z" />,
  reviews: <path d="m10 1.8 2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4-4 5.6-.8z" />,
  menu: <path d="M3 5h14a1 1 0 1 1 0 2H3a1 1 0 1 1 0-2zm0 4h14a1 1 0 1 1 0 2H3a1 1 0 1 1 0-2zm0 4h14a1 1 0 1 1 0 2H3a1 1 0 1 1 0-2z" />,
  settings: <path d="M2 5.6a1 1 0 0 1 1-1h7.3a2.7 2.7 0 0 1 5.1 0H17a1 1 0 1 1 0 2h-1.6a2.7 2.7 0 0 1-5.1 0H3a1 1 0 0 1-1-1zm0 8.8a1 1 0 0 1 1-1h1.6a2.7 2.7 0 0 1 5.1 0H17a1 1 0 1 1 0 2H9.7a2.7 2.7 0 0 1-5.1 0H3a1 1 0 0 1-1-1z" />,
  chevronRight: <path d="M7.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 1 1-1.4-1.4L11.6 10 7.3 5.7a1 1 0 0 1 0-1.4z" />,
  chevronLeft: <path d="M12.7 4.3a1 1 0 0 1 0 1.4L8.4 10l4.3 4.3a1 1 0 1 1-1.4 1.4l-5-5a1 1 0 0 1 0-1.4l5-5a1 1 0 0 1 1.4 0z" />,
  chevronDown: <path d="M4.3 7.3a1 1 0 0 1 1.4 0L10 11.6l4.3-4.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 0 1 0-1.4z" />,
  chevronUp: <path d="M15.7 12.7a1 1 0 0 1-1.4 0L10 8.4l-4.3 4.3a1 1 0 1 1-1.4-1.4l5-5a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4z" />,
  close: <path d="M5.3 5.3a1 1 0 0 1 1.4 0L10 8.6l3.3-3.3a1 1 0 1 1 1.4 1.4L11.4 10l3.3 3.3a1 1 0 0 1-1.4 1.4L10 11.4l-3.3 3.3a1 1 0 0 1-1.4-1.4L8.6 10 5.3 6.7a1 1 0 0 1 0-1.4z" />,
  copy: <path d="M7 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 2v8h8V4zM3 7a1 1 0 0 1 1 1v8h8a1 1 0 1 1 0 2H4a2 2 0 0 1-2-2V8a1 1 0 0 1 1-1z" />,
  plus: <path d="M10 3a1 1 0 0 1 1 1v5h5a1 1 0 1 1 0 2h-5v5a1 1 0 1 1-2 0v-5H4a1 1 0 1 1 0-2h5V4a1 1 0 0 1 1-1z" />,
  external: <path d="M11 3a1 1 0 1 1 0-2h6a1 1 0 0 1 1 1v6a1 1 0 1 1-2 0V4.4l-7.3 7.3a1 1 0 0 1-1.4-1.4L14.6 3zM3 5a2 2 0 0 1 2-2h3a1 1 0 0 1 0 2H5v10h10v-3a1 1 0 1 1 2 0v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  check: <path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4l3.3 3.3 7.3-7.3a1 1 0 0 1 1.4 0z" />,
  lock: <path d="M10 2a4 4 0 0 0-4 4v2h-.5A1.5 1.5 0 0 0 4 9.5v7A1.5 1.5 0 0 0 5.5 18h9a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 14.5 8H14V6a4 4 0 0 0-4-4zm-2 6V6a2 2 0 1 1 4 0v2z" />,
  search: <path fillRule="evenodd" clipRule="evenodd" d="M8.5 2a6.5 6.5 0 1 0 3.9 11.7l3.4 3.4a1 1 0 0 0 1.4-1.4l-3.4-3.4A6.5 6.5 0 0 0 8.5 2zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z" />,
  bell: <path d="M10 2a5 5 0 0 0-5 5v2.6c0 .5-.2 1-.5 1.4l-1.3 1.6a1 1 0 0 0 .8 1.7h12a1 1 0 0 0 .8-1.7L15.5 11a2.2 2.2 0 0 1-.5-1.4V7a5 5 0 0 0-5-5zM8 15.5a2 2 0 0 0 4 0z" />,
  providers: (
    <>
      <path d="M3 2.6h14a1 1 0 0 1 1 1v2.5a2.667 2.667 0 0 1-5.333 0 2.667 2.667 0 0 1-5.334 0A2.667 2.667 0 0 1 2 6.1V3.600a1 1 0 0 1 1-1z" />
      <path fillRule="evenodd" d="M3.4 10.300h13.200v5.900a1.500 1.500 0 0 1-1.500 1.500H4.900a1.500 1.500 0 0 1-1.500-1.500zm5.100 2.500v4.900h3v-4.900z" />
    </>
  ),
  members: (
    <>
      <circle cx="7.2" cy="6.1" r="3.3" />
      <path d="M1.4 16.6c0-3.1 2.6-5.3 5.8-5.3s5.800 2.200 5.800 5.300c0 .800-.600 1.400-1.400 1.400H2.800c-.800 0-1.400-.600-1.400-1.400z" />
      <circle cx="14.500" cy="6.900" r="2.600" />
      <path d="M14.600 11.200c2.300 0 4 1.600 4 3.900 0 .700-.500 1.200-1.200 1.200h-2.700c0-1.900-.700-3.600-1.900-4.800.500-.200 1.100-.300 1.800-.300z" />
    </>
  ),
  operators: (
    <>
      <circle cx="7.2" cy="6.1" r="3.3" />
      <path d="M1.4 16.6c0-3.1 2.6-5.3 5.8-5.3s5.800 2.200 5.800 5.300c0 .800-.600 1.400-1.400 1.400H2.800c-.800 0-1.400-.600-1.400-1.400z" />
      <circle cx="14.500" cy="6.900" r="2.600" />
      <path d="M14.600 11.200c2.300 0 4 1.600 4 3.900 0 .700-.500 1.200-1.200 1.200h-2.700c0-1.900-.700-3.600-1.900-4.800.500-.200 1.100-.300 1.800-.300z" />
    </>
  ),
} as const;

/** Icons drawn only as outlines (the profile screen, #835). */
const OUTLINE_ONLY = {
  camera: <><path d="M2 6.5h2.8l1.2-2h8l1.2 2H18a.5.5 0 0 1 .5.5v9a.5.5 0 0 1-.5.5H2a.5.5 0 0 1-.5-.5V7a.5.5 0 0 1 .5-.5Z" /><circle cx="10" cy="11" r="3" /></>,
  eye: <><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.500 15.500 10 15.500 1.500 10 1.500 10Z" /><circle cx="10" cy="10" r="2.500" /></>,
  person: <><circle cx="10" cy="7" r="3.500" /><path d="M3.500 17.500c1-3 3.300-4.500 6.500-4.500s5.500 1.500 6.500 4.500" /></>,
  tag: <><path d="M2.500 9.500V3.500a1 1 0 0 1 1-1h6l8 8-7 7Z" /><circle cx="6.500" cy="6.500" r="1" /></>,
  shop: <><path d="M3.500 9v8.500h13V9M2.500 8.500 4.500 3.500h11l2 5c0 1.300-1 2.300-2.200 2.300S13 9.800 13 8.500c0 1.300-1.300 2.300-3 2.300S7 9.800 7 8.500c0 1.300-1.100 2.300-2.300 2.300S2.500 9.800 2.500 8.500ZM8 17.500v-4h4v4" /></>,
  bag: <><rect x="2.500" y="7" width="15" height="10" rx="2" /><path d="M7 7V4.500h6V7M2.500 11.500h15" /></>,
  // 分析 (#946): horizontal bars, as the screen's charts.
  analytics: <path d="M3 3v14h14M6 7h8M6 10.500h5M6 14h9" />,
} as const;

export type HostIconName = keyof typeof PATHS | keyof typeof OUTLINE_ONLY;

const OUTLINE_PATHS: Partial<Record<HostIconName, ReactNode>> = {
  ...OUTLINE_ONLY,
  bookings: <><path d="M2.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v2.4a2.6 2.6 0 0 0 0 5.2V16a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 1 16v-2.4a2.6 2.6 0 0 0 0-5.2V6a1.5 1.5 0 0 1 1.5-1.5Z" /><path d="M13 7.5V9m0 2v1.5" /></>,
  calendar: <><rect x="1.5" y="3.5" width="17" height="15" rx="2.5" /><path d="M5.5 1.5v4m9-4v4m-13 3h17" /></>,
  experiences: <><rect x="1.5" y="1.5" width="17" height="17" rx="3" /><circle cx="6.5" cy="6.5" r="1.25" /><path d="m2 15 4.5-4 3.8 3.4 3-2.6 5.2 4.5" /></>,
  messages: <path d="M4 2h12a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 16 15h-3l-3 3-3-3H4a2.5 2.5 0 0 1-2.5-2.5v-8A2.5 2.5 0 0 1 4 2Z" />,
  menu: <path d="M2 5h16M2 10h16M2 15h16" />,
  settings: <><path d="M2 5h7m5 0h4M2 15h4m5 0h7" /><circle cx="11.5" cy="5" r="2.5" /><circle cx="8.5" cy="15" r="2.5" /></>,
  plus: <path d="M10 3v14M3 10h14" />,
  chevronLeft: <path d="m12.5 3.5-6.5 6.5 6.5 6.5" />,
  chevronRight: <path d="m7.5 3.5 6.5 6.5-6.5 6.5" />,
  external: <><path d="M11 3h6v6M17 3l-8 8" /><path d="M16 12v4a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 16V6a1.5 1.5 0 0 1 1.5-1.5h4" /></>,
  providers: <><circle cx="10" cy="7" r="3.5" /><path d="M3 18a7 7 0 0 1 14 0" /></>,
  members: <><circle cx="7.5" cy="7" r="3" /><path d="M2 17a5.5 5.5 0 0 1 11 0M13 4.2a3 3 0 0 1 0 5.600M15 12.500a5.500 5.500 0 0 1 3 4.500" /></>,
  operators: <><circle cx="7.5" cy="7" r="3" /><path d="M2 17a5.5 5.5 0 0 1 11 0M13 4.2a3 3 0 0 1 0 5.600M15 12.500a5.500 5.500 0 0 1 3 4.500" /></>,
  bell: <path d="M10 2a5 5 0 0 0-5 5v3l-1.5 3.5h13L15 10V7a5 5 0 0 0-5-5zM8 16.5a2 2 0 0 0 4 0" />,
  search: <><circle cx="9" cy="9" r="6" /><path d="m13.500 13.500 4 4" /></>,
  sales: <path d="M3 17v-6M10 17V7M17 17V3" />,
  reviews: <path d="m10 2 2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4-4 5.6-.8z" />,
  article: <path d="M4 2h8l4 4v12H4zM7 10h6M7 14h6" />,
  home: <path d="M3 8.5 10 3l7 5.5V17H3zM8 17v-5h4v5" />,
  chevronUp: <path d="m4 12.5 6-6 6 6" />,
};

export function HostIcon({ name, className = "size-5", outline = false }: { name: HostIconName; className?: string; outline?: boolean }) {
  if ((outline || name in OUTLINE_ONLY) && OUTLINE_PATHS[name]) {
    return (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
        {OUTLINE_PATHS[name]}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      {name in PATHS ? PATHS[name as keyof typeof PATHS] : null}
    </svg>
  );
}
