import type { NextConfig } from "next";

// /admin shows client data, so nothing third-party may run there. This also
// blocks the Google tags that the root layout loads on every route.
const adminHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      // Thumbtack gives some photos only to a browser, not to our server.
      "img-src 'self' data: https://www.thumbtack.com",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
];
const noStore = [{ key: "Cache-Control", value: "private, no-store" }];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/admin/:path*", headers: adminHeaders },
      { source: "/api/admin/:path*", headers: adminHeaders },
      { source: "/admin/:path*", headers: noStore },
      // The photo route sets its own: these headers would replace it, and every photo would load again each time.
      { source: "/api/admin/:path((?!leads/[^/]+/photo$).*)", headers: noStore },
    ];
  },
  async redirects() {
    return [
      // Dropped the Manhasset service area — preserve any inbound links/SEO.
      {
        source: "/service-areas/manhasset",
        destination: "/service-areas",
        permanent: true, // permanent redirect (Next emits 308; SEO-equivalent to 301)
      },
      // Retired the Manhattan move-in PPC landing page.
      {
        source: "/move-in-nyc",
        destination: "/",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
