"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Silent product loop under the hero, in the same dark app frame as the static mock.
 * Switch it on by filling HERO_VIDEO once the files exist in public/landing/ (fm/hh-video delivers them).
 * Until then the landing keeps the static mock (HeroStage).
 */
// 25 s silent loop of the live /agent flow, 1600x900 (from fm/hh-video). Set to null to fall back to the static mock.
// `still`: show only this current screenshot of production /agent (no video, no filter) until the loop is re-recorded.
export const HERO_VIDEO: { mp4: string; webm: string; poster: string; aspect: string; still?: string } | null = { mp4: "/landing/demo-loop.mp4", webm: "/landing/demo-loop.webm", poster: "/landing/poster.jpg", aspect: "16 / 9", still: "/landing/agent-still.jpg" };

export function HeroVideo({ mp4, webm, poster, aspect, still: stillImage }: { mp4: string; webm: string; poster: string; aspect: string; still?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  // Reduced motion: poster only, no video element at all.
  const [still, setStill] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setStill(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  // Load and play only while visible; pause when scrolled away.
  useEffect(() => {
    const el = ref.current;
    if (!el || still) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) el.play().catch(() => {});
      else el.pause();
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [still]);
  if (stillImage) {
    return (
      <div className="ml-ui" style={{ borderRadius: 12, overflow: "hidden", aspectRatio: aspect, background: "#f5f6f1" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot */}
        <img src={stillImage} alt="MatchLab agent with a screening result: ranked trials with verdicts, specialist agents and the live trace" width={1600} height={900} fetchPriority="high" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      </div>
    );
  }
  // The recorded loop predates the white bots and still shows NVIDIA-green orbs: render it monochrome
  // (pearl white / graphite) until it is re-recorded.
  return (
    <div className="ml-ui" style={{ borderRadius: 12, overflow: "hidden", aspectRatio: aspect, background: "#1a1614", filter: "grayscale(1)" }}>
      {still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="MatchLab screening a patient" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      ) : (
        <video ref={ref} muted autoPlay playsInline loop preload="none" poster={poster} aria-label="MatchLab screening a patient" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}>
          <source src={webm} type="video/webm" />
          <source src={mp4} type="video/mp4" />
        </video>
      )}
    </div>
  );
}
