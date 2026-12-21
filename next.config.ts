import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  outputFileTracingRoot: process.cwd(),
  images: {
    remotePatterns: [],
  },
  turbopack: {},
};

export default nextConfig;
