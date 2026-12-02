import { permanentRedirect } from "next/navigation";

// "How MatchLab is built" moved to /how-it-works; old links keep working.
export default function PartnersRedirect() {
  permanentRedirect("/how-it-works");
}
