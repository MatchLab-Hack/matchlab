import { createOrbTheme } from "orbloom";

/** orbloom (MIT, Ricky Bharti) spiral orb in MatchLab pearl white and accent blue on graphite; shared by voice mode and the panel status orb. */
export const ORB_THEME = createOrbTheme({
  preset: "spiral-cyan-02",
  id: "matchlab-pearl",
  colors: { base: "#14161a", accents: ["#2257D6", "#9DB8F2", "#F4F5F8"] },
});
