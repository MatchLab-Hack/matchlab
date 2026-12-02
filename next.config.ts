import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  // Landing hero animation: on|off at build time (default off); ?hero=on|off overrides it per visit.
  env: { MATCHLAB_HERO_ANIMATION: process.env.MATCHLAB_HERO_ANIMATION ?? "off" },
};
export default config;
