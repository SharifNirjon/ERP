import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The parent "Reqpo trial" folder has its own package-lock.json (from the
  // unrelated MERN app), which makes Turbopack misdetect the workspace root.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
