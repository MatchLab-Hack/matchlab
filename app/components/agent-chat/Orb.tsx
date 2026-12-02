/** A glass-and-light orb: the face of an agent. No faces, no mascot. */
export function Orb({ tint, size = 36, thinking = false, level = 0, className = "" }: { tint: string; size?: number; thinking?: boolean; level?: number; className?: string }) {
  const scale = 1 + Math.min(0.18, Math.max(0, level) * 0.18);
  return (
    <span
      aria-hidden
      className={`ac-orb relative inline-block shrink-0 rounded-full ${thinking ? "ac-orb-think" : ""} ${className}`}
      style={{
        width: size,
        height: size,
        transform: level ? `scale(${scale})` : undefined,
        background: `radial-gradient(circle at 34% 28%, #ffffff 0%, color-mix(in oklab, ${tint} 35%, white) 22%, ${tint} 62%, color-mix(in oklab, ${tint} 70%, black) 100%)`,
        boxShadow: `0 0 0 1px color-mix(in oklab, ${tint} 30%, transparent), 0 ${Math.round(size / 10)}px ${Math.round(size / 3)}px color-mix(in oklab, ${tint} 38%, transparent)`,
        ["--orb-tint" as string]: tint,
      }}
    />
  );
}
