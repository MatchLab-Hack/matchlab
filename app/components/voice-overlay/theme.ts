import { createOrbTheme } from "orbloom";

/** orbloom (MIT, Ricky Bharti) spiral orb in MatchLab / NVIDIA green; shared by voice mode and the panel status orb. */
export const ORB_THEME = createOrbTheme({
  preset: "spiral-cyan-02",
  id: "matchlab-green",
  colors: { base: "#0C2410", accents: ["#76B900", "#A3D65C", "#E8F8D0"] },
});
