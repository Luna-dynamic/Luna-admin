const framePolicy = (embedded) => [
  { key: "X-Frame-Options", value: embedded ? "SAMEORIGIN" : "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors " + (embedded ? "'self'" : "'none'") + "; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: { "/api/**": ["./public/invoice-generator/assets/logo.png"] },
  async headers() {
    return [
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        ...framePolicy(false),
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ] },
      // Only the two document editors are embedded by the signed-in dashboard.
      { source: "/:generator(invoice-generator|expense-claim)/index.html", headers: [
        ...framePolicy(true),
        { key: "Cache-Control", value: "private, no-store" },
      ] },
      { source: "/:area(auth|api|dashboard|profile)/:path*", headers: [
        { key: "Cache-Control", value: "private, no-store" },
      ] },
    ];
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'i.imgur.com',
      },
      {
        protocol: 'https',
        hostname: 'i.ibb.co',
      },
    ],
  },
}

export default nextConfig
