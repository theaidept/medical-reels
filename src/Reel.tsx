import { useMemo } from "react";
import { AbsoluteFill, Easing, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { getTemplate } from "./templates";
import { buildTimeline, toPages, zoomTimes, type Segment } from "./timing";
import type { CaptionStyle, ReelProps, Template } from "./types";

const FONT = "Inter, sans-serif";
const resolve = (src: string) => (/^https?:/.test(src) ? src : staticFile(src));
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

const useZoom = (t: Template, props: ReelProps) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  if (t.zoom.mode === "none") return 1;
  if (t.zoom.mode === "drift") return interpolate(frame, [0, durationInFrames], [1, t.zoom.scale], clamp);
  let scale = 1;
  for (const s of zoomTimes(props.words, durationInFrames / fps)) {
    const f = frame - s * fps;
    const v = interpolate(f, [0, 6, 36, 46], [1, t.zoom.scale, t.zoom.scale, 1], { ...clamp, easing: Easing.inOut(Easing.ease) });
    scale = Math.max(scale, v);
  }
  return scale;
};

const Clips: React.FC<{ src: string; segments: Segment[] }> = ({ src, segments }) => {
  let at = 0;
  return segments.map((s) => {
    const from = at;
    at += s.to - s.from;
    return (
      <Sequence key={s.from} from={from} durationInFrames={s.to - s.from} premountFor={20}>
        <OffthreadVideo src={resolve(src)} trimBefore={s.from} trimAfter={s.to} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      </Sequence>
    );
  });
};

const Footage: React.FC<{ t: Template; p: ReelProps; segments: Segment[] }> = ({ t, p, segments }) => {
  const { width, height } = useVideoConfig();
  const zoom = useZoom(t, p);
  const wide = p.sourceWidth / p.sourceHeight > width / height + 0.15;
  const grade = t.grade === "none" ? undefined : t.grade;
  if (!wide) {
    return (
      <AbsoluteFill style={{ transform: `scale(${zoom})`, filter: grade }}>
        <Clips src={p.src} segments={segments} />
      </AbsoluteFill>
    );
  }
  // Wide footage: a square window below the title, over a backdrop in the template's colour.
  const h = width;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, #0B1220, ${t.colors.accent})` }}>
      <div style={{ position: "absolute", top: Math.round(height * 0.29), left: 0, width, height: h, overflow: "hidden" }}>
        <div style={{ width: "100%", height: "100%", transform: `scale(${zoom})`, filter: grade }}>
          <Clips src={p.src} segments={segments} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

const Captions: React.FC<{ t: Template; p: ReelProps }> = ({ t, p }) => {
  const frame = useCurrentFrame();
  const { fps, height } = useVideoConfig();
  const now = frame / fps;
  const page = toPages(p.words, t.wordsPerPage).find((x) => now >= x.start && now < x.end);
  if (!page) return null;
  const pop = spring({ frame: frame - Math.round(page.start * fps), fps, config: { damping: 14, stiffness: 220 } });
  return (
    <div style={{ position: "absolute", left: 80, right: 80, top: height * t.captionY, transform: `translateY(-50%) scale(${0.86 + 0.14 * pop})`, display: "flex", justifyContent: "center" }}>
      <div style={{
        display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.1em 0.36em",
        padding: t.colors.panel ? "26px 40px" : 0, borderRadius: 28, background: t.colors.panel ?? "transparent",
        fontFamily: FONT, fontWeight: t.font.weight, fontSize: t.font.size, lineHeight: 1.12, letterSpacing: "-0.02em",
        textTransform: t.font.uppercase ? "uppercase" : "none",
        textShadow: t.colors.panel ? "none" : "0 4px 0 rgba(0,0,0,.55), 0 0 26px rgba(0,0,0,.55)",
      }}>
        {page.words.map((w, i) => {
          const active = now >= w.start && now < (page.words[i + 1]?.start ?? page.end);
          return (
            <span key={i} style={{ color: active || w.key ? t.colors.active : t.colors.text, transform: active ? "translateY(-0.07em)" : "none", display: "inline-block" }}>
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

const Title: React.FC<{ t: Template; p: ReelProps }> = ({ t, p }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const inn = spring({ frame, fps, config: { damping: 16 } });
  const out = interpolate(frame, [fps * 2.6, fps * 3], [1, 0], clamp);
  const label = { none: null, stamp: "MYTH OR FACT?", counter: "QUICK TIPS", steps: "STEP BY STEP", question: "YOU ASKED" }[t.overlay];
  if (out === 0 || !p.title.trim()) return null;
  return (
    <div style={{ position: "absolute", top: 210, left: 80, right: 80, opacity: out, transform: `translateY(${(1 - inn) * -80}px)`, fontFamily: FONT, textAlign: "center" }}>
      {label && (
        <div style={{ display: "inline-block", background: t.colors.accent, color: "#fff", fontWeight: 900, fontSize: 38, letterSpacing: "0.06em", padding: "12px 28px", borderRadius: 14, marginBottom: 22, transform: t.overlay === "stamp" ? "rotate(-3deg)" : undefined }}>{label}</div>
      )}
      <div style={{ color: "#fff", fontWeight: 900, fontSize: 84, lineHeight: 1.05, letterSpacing: "-0.03em", textShadow: "0 4px 24px rgba(0,0,0,.6)" }}>{p.title}</div>
    </div>
  );
};

const Progress: React.FC<{ t: Template }> = ({ t }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return <div style={{ position: "absolute", left: 0, bottom: 0, height: 14, width: `${((frame + 1) / durationInFrames) * 100}%`, background: t.colors.accent }} />;
};

const withStyle = (t: Template, s: CaptionStyle): Template => ({
  ...t,
  captionY: s.y ?? t.captionY,
  font: { ...t.font, size: s.size ?? t.font.size, uppercase: s.uppercase ?? t.font.uppercase },
  colors: { ...t.colors, text: s.textColor ?? t.colors.text, active: s.activeColor ?? t.colors.active },
});

export const Reel: React.FC<ReelProps> = (source) => {
  const t = withStyle(getTemplate(source.templateId), source.style);
  const { words, pace, typed, durationInSeconds } = source;
  const timeline = useMemo(() => buildTimeline({ words, pace, typed, durationInSeconds }), [words, pace, typed, durationInSeconds]);
  const p = { ...source, words: timeline.words };
  return (
    <AbsoluteFill style={{ backgroundColor: "#0B1220" }}>
      <Footage t={t} p={p} segments={timeline.segments} />
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,.42), transparent 34%, transparent 55%, rgba(0,0,0,.45))" }} />
      <Title t={t} p={p} />
      <Captions t={t} p={p} />
      <Progress t={t} />
    </AbsoluteFill>
  );
};
