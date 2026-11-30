/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export so the build can deploy to Vercel as plain files.
  // Fuji testnet ONLY — no mainnet anywhere in this app.
  output: "export",
  images: { unoptimized: true },
  trailingSlash: false,
};

export default nextConfig;
