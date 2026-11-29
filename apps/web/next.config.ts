import path from "node:path";
import type { NextConfig } from "next";

// Headers here are fixed at build time. Anything that differs per environment
// (indexing, host sign-up, API mode) is read at request time in src/lib/config.ts,
// so one reviewed image can be promoted from preview to production.

/**
 * The site's Content-Security-Policy. Only `frame-src` and `frame-ancestors` vary (#638, docs/embed.md); the defaults give the
 * policy every route has always had, character for character.
 */
function contentSecurityPolicy({ frameSrc = "https://www.youtube-nocookie.com", frameAncestors = "'none'" }: { frameSrc?: string; frameAncestors?: string } = {}): string {
  return [
    "default-src 'self'",
    "img-src 'self' data: blob: https:",
    "worker-src 'self' blob:",
    `media-src 'self' ${process.env.NEXT_PUBLIC_NIHO_WEB_ORIGIN ?? "https://niho.life"}`,
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // Next.js inlines its bootstrap script. A nonce-based policy is planned with #12/#15.
    `script-src 'self' 'unsafe-inline' https://cloud.umami.is https://www.googletagmanager.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
    `connect-src 'self' ${process.env.NEXT_PUBLIC_NIHO_WEB_ORIGIN ?? "https://niho.life"} https://gateway.umami.is https://storage.googleapis.com https://www.googletagmanager.com https://*.google-analytics.com https://*.google.com https://api.mapbox.com https://events.mapbox.com https://*.tiles.mapbox.com`,
    `frame-src ${frameSrc}`,
    `frame-ancestors ${frameAncestors}`,
    "base-uri 'self'",
    // NIHO too: a traveler's log in is a form post answered with a redirect to NIHO (#597), and Chromium holds a redirect to form-action.
    `form-action 'self' ${process.env.NEXT_PUBLIC_NIHO_WEB_ORIGIN ?? "https://niho.life"} https://checkout.stripe.com https://connect.stripe.com https://stripe.com`,
  ].join("; ");
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Keeps booking URLs out of the Referer sent to Stripe or other sites.
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy() },
];

/** Pages that carry booking input or personal results: never cached, never indexed. */
const privatePageHeaders = [
  { key: "Cache-Control", value: "private, no-store, max-age=0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

/**
 * Host console (#86): private like the booking pages. `same-origin` replaces
 * `no-referrer` so the console's own POSTs carry a real Origin header (with
 * no-referrer, browsers send `Origin: null` and the same-origin check would fail).
 * Other sites still get no Referer.
 */
const hostConsoleHeaders = [...privatePageHeaders, { key: "Referrer-Policy", value: "same-origin" }];

/**
 * The booking widget (#638, docs/embed.md): only `/embed/*` may be framed, by any https site (and localhost while developing).
 * Private like the booking pages. Every other directive is the site's own.
 */
const embedHeaders = [
  ...privatePageHeaders,
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy({ frameAncestors: `'self' https:${process.env.NODE_ENV === "development" ? " http://localhost:* http://127.0.0.1:*" : ""}` }),
  },
];

/**
 * The host console frames this site's own widget as the preview in 自分のサイトに貼る. The console moves between its pages
 * without reloading the document, so the policy of whichever console page loaded first decides: every /host page may
 * frame this origin (and of this origin only /embed lets itself be framed). The console itself is still never framed.
 */
const hostFrameHeaders = [{ key: "Content-Security-Policy", value: contentSecurityPolicy({ frameSrc: "'self' https://www.youtube-nocookie.com" }) }];

/**
 * Crawlers that read `<head>` from the first HTML bytes and never run JavaScript.
 * Next streams metadata after the shell (so `title`, canonical and `robots` land after `</head>`)
 * for every other User-Agent; these get blocking metadata instead (#139).
 * Setting this option replaces Next's default list (node_modules/next/dist/shared/lib/router/utils/html-bots.js),
 * so that list is repeated first. The generic `bot|crawl|spider` tail catches crawlers not named here.
 */
export const HTML_LIMITED_BOTS = new RegExp(
  [
    // Next's default list
    "[\\w-]+-Google", "Google-[\\w-]+", "Chrome-Lighthouse", "Slurp", "DuckDuckBot", "baiduspider", "yandex", "sogou", "bitlybot",
    "tumblr", "vkShare", "quora link preview", "redditbot", "ia_archiver", "Bingbot", "BingPreview", "applebot", "facebookexternalhit",
    "facebookcatalog", "Twitterbot", "LinkedInBot", "Slackbot", "Discordbot", "WhatsApp", "SkypeUriPreview", "Yeti", "googleweblight",
    // Search engines and AI crawlers or fetchers that did not match it
    "Googlebot", "GoogleOther", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "Claude-Web",
    "anthropic-ai", "PerplexityBot", "Perplexity-User", "CCBot", "Amazonbot", "Bytespider", "meta-external", "cohere-ai", "DuckAssistBot",
    "MistralAI-User", "YouBot", "Diffbot", "PetalBot",
    "bot", "crawl", "spider",
  ].join("|"),
  "i",
);

const nextConfig: NextConfig = {
  // Self-contained server for the container image (docs/adr/0001-web-stack.md).
  output: "standalone",
  htmlLimitedBots: HTML_LIMITED_BOTS,
  outputFileTracingRoot: path.join(process.cwd(), "../.."),
  outputFileTracingIncludes: {
    "/booking/terms": ["../../docs/experience-sales-terms.md"],
    "/ja/booking/terms": ["../../docs/experience-sales-terms.md"],
    "/seller/niho-support": ["../../docs/experience-sales-terms.md"],
    "/host/terms/sales/*": ["../../docs/experience-sales-terms.md"],
  },
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@niho-experience/api-client", "@niho-experience/experience-domain", "@niho-experience/experience-store", "@niho-experience/experience-payments", "@niho-experience/google-calendar", "@niho-experience/web-push"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // 旅行者のアカウント (Epic #591, #597): the log in page, the signed-in page and their routes.
      // `same-origin`, not `no-referrer`: the pages' own form posts must carry this site's Origin (with no-referrer browsers send
      // `Origin: null` and the routes' same-origin check would refuse them), as the host console's do.
      { source: "/account", headers: hostConsoleHeaders },
      { source: "/account/:path*", headers: hostConsoleHeaders },
      { source: "/experiences/:slug/book", headers: privatePageHeaders },
      { source: "/ja/experiences/:slug/book", headers: privatePageHeaders },
      { source: "/booking/:path*", headers: privatePageHeaders },
      { source: "/ja/booking/:path*", headers: privatePageHeaders },
      { source: "/preview/:path*", headers: privatePageHeaders },
      // The guest's reply page (#105): its one-time token is in the fragment; the page is private all the same.
      { source: "/questions/:path*", headers: privatePageHeaders },
      { source: "/reviews/write", headers: privatePageHeaders },
      { source: "/write", headers: hostConsoleHeaders },
      { source: "/write/:path+", headers: hostConsoleHeaders },
      // The guest's booking pages (#285 slice 6): the link's grant is in the fragment and the booking behind a cookie;
      // root and children explicit, as for /admin.
      { source: "/bookings", headers: privatePageHeaders },
      { source: "/bookings/:path+", headers: privatePageHeaders },
      // `:path+` leaves /host itself (the public introduction) indexable.
      { source: "/host/:path+", headers: hostConsoleHeaders },
      { source: "/host/invitations/:path+", headers: [...privatePageHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      // The emailed sign-in link (Experience host accounts, ADR 0003): its token is in the fragment; its page posts with
      // `referrerPolicy: same-origin` so the POST still carries this site's Origin.
      { source: "/host/auth/open", headers: [...privatePageHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/host/auth/invite", headers: [...privatePageHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/host/auth/team-invite", headers: [...privatePageHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/host/auth/callback", headers: [...privatePageHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      // 設定 › カレンダー's bookings feed (#109): the secret is the path, read by calendar apps; never archived, never in a Referer.
      // These headers win over the route's own (Next.js keeps a header already set), so they say the same.
      {
        source: "/host/calendar/feed/:path+",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      // The whole admin surface is private, including its entrance. Keep root and children
      // explicit so changes in path-pattern handling cannot accidentally leave /admin public.
      { source: "/admin", headers: hostConsoleHeaders },
      { source: "/admin/:path+", headers: hostConsoleHeaders },
      // The retired /editor responds 410 and stays private and uncached.
      { source: "/editor", headers: hostConsoleHeaders },
      { source: "/editor/:path+", headers: hostConsoleHeaders },
      // After "/:path*": for the same key the later rule wins (Next.js「Header Overriding Behavior」), so only these routes
      // get their own Content-Security-Policy. /host keeps the host console's other headers from "/host/:path+".
      { source: "/embed/:path*", headers: embedHeaders },
      { source: "/host/:path*", headers: hostFrameHeaders },
    ];
  },
};

export default nextConfig;
