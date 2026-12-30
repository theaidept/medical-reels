import { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, Easing, Html5Audio, Img, OffthreadVideo, Sequence, interpolate, spring, staticFile, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";
import { isLibrary } from "./library";
import { getTemplate } from "./templates";
import { buildTimeline, toPages, zoomTimes, type Segment, type Timeline } from "./timing";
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

type ClipsProps = { p: ReelProps; segments: Segment[]; fit?: "contain" };
const Clips: React.FC<ClipsProps> = ({ p, segments, fit }) => {
  const clean = p.clean && p.cleanSrc;
  let at = 0;
  return segments.map((s, i) => {
    const from = at;
    at += s.to - s.from;
    // With "zoom", every second part is slightly closer, which hides the jump.
    const closer = p.joins === "zoom" && i % 2 === 1 ? "scale(1.09)" : undefined;
    return (
      <Sequence key={s.from} from={from} durationInFrames={s.to - s.from} premountFor={20}>
        <OffthreadVideo src={resolve(p.src)} trimBefore={s.from} trimAfter={s.to} muted={!!clean} style={{ width: "100%", height: "100%", objectFit: fit ?? "cover", transform: closer }} />
        {clean && <Html5Audio src={resolve(clean)} trimBefore={s.from} trimAfter={s.to} />}
      </Sequence>
    );
  });
};

const Footage: React.FC<{ t: Template; p: ReelProps; segments: Segment[] }> = ({ t, p, segments }) => {
  const { width, height } = useVideoConfig();
  const zoom = useZoom(t, p);
  const wide = (p.format ?? "9:16") === "9:16" && p.sourceWidth / p.sourceHeight > width / height + 0.15;
  const grade = t.grade === "none" ? undefined : t.grade;
  // Upright footage in a wide video: show all of it in the middle.
  if (width > height && p.sourceWidth < p.sourceHeight) {
    return (
      <AbsoluteFill style={{ background: `linear-gradient(90deg, #0B1220, ${t.colors.accent}, #0B1220)` }}>
        <AbsoluteFill style={{ transform: `scale(${zoom})`, filter: grade }}><Clips p={p} segments={segments} fit="contain" /></AbsoluteFill>
      </AbsoluteFill>
    );
  }
  if (!wide) {
    return (
      <AbsoluteFill style={{ transform: `scale(${zoom})`, filter: grade }}>
        <Clips p={p} segments={segments} />
      </AbsoluteFill>
    );
  }
  // Wide footage: a square window below the title, over a backdrop in the template's colour.
  const h = width;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(180deg, #0B1220, ${t.colors.accent})` }}>
      <div style={{ position: "absolute", top: Math.round(height * 0.29), left: 0, width, height: h, overflow: "hidden" }}>
        <div style={{ width: "100%", height: "100%", transform: `scale(${zoom})`, filter: grade }}>
          <Clips p={p} segments={segments} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

const InsertView: React.FC<{ src: string; kind: string; frames: number }> = ({ src, kind, frames }) => {
  const frame = useCurrentFrame();
  const fill = { width: "100%", height: "100%", objectFit: "cover" } as const;
  const opacity = interpolate(frame, [0, 5, frames - 5, frames], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ opacity, overflow: "hidden", backgroundColor: "#0B1220" }}>
      {kind === "video" ? <OffthreadVideo src={resolve(src)} muted style={fill} />
        : <Img src={resolve(src)} style={{ ...fill, transform: `scale(${interpolate(frame, [0, frames], [1, 1.08], clamp)})` }} />}
    </AbsoluteFill>
  );
};

/** Where each image or clip lands on the finished reel, in frames. */
export const placeInserts = (p: ReelProps, tl: Timeline, fps: number) =>
  (p.inserts ?? []).flatMap((x) => {
    const m = p.media?.[x.assetId];
    if (!m || m.kind === "audio") return [];
    const from = Math.round(tl.move(x.start) * fps);
    const wanted = Math.min(x.duration, m.kind === "video" && m.duration ? m.duration : Infinity);
    const frames = Math.min(Math.floor(wanted * fps), tl.frames - from);
    return frames > 10 ? [{ ...x, ...m, from, frames }] : [];
  });

const Sounds: React.FC<{ p: ReelProps; tl: Timeline; inserts: { from: number }[] }> = ({ p, tl, inserts }) => {
  const { fps } = useVideoConfig();
  const track = p.music && p.soundBase && isLibrary(p.music.assetId) ? { src: `${p.soundBase}${p.music.assetId}.m4a`, kind: "audio" } : undefined;
  const music = p.music ? track ?? p.media?.[p.music.assetId] : undefined;
  const level = p.music?.volume ?? 0;
  // Quieter while someone speaks, and a soft ending.
  const volume = (f: number) => {
    const now = f / fps;
    const gap = p.typed ? Infinity : Math.min(Infinity, ...tl.words.map((w) => (now < w.start ? w.start - now : now > w.end ? now - w.end : 0)));
    return level * interpolate(Math.min(gap, 1), [0.25, 0.8], [0.3, 1], clamp) * interpolate(f, [tl.frames - fps, tl.frames], [1, 0], clamp);
  };
  return (<>
    {music?.kind === "audio" && <Html5Audio src={resolve(music.src)} loop volume={volume} />}
    {p.sounds && p.soundBase && inserts.map((x) => <Sequence key={`w${x.from}`} from={Math.max(0, x.from - 5)} durationInFrames={14}><Html5Audio src={`${p.soundBase}whoosh.wav`} volume={0.5} /></Sequence>)}
    {p.sounds && p.soundBase && tl.words.filter((w) => w.key).map((w) => <Sequence key={`p${w.start}`} from={Math.round(w.start * fps)} durationInFrames={5}><Html5Audio src={`${p.soundBase}pop.wav`} volume={0.35} /></Sequence>)}
  </>);
};

const Flashes: React.FC<{ segments: Segment[] }> = ({ segments }) => {
  const frame = useCurrentFrame();
  let at = 0, opacity = 0;
  for (const s of segments.slice(0, -1)) { at += s.to - s.from; opacity = Math.max(opacity, interpolate(frame - at, [-2, 0, 6], [0, 0.55, 0], clamp)); }
  return opacity ? <AbsoluteFill style={{ background: "#fff", opacity }} /> : null;
};

/** Loads the bundled emoji font only when a reel uses it, and holds the export until it is ready. */
const useEmojiFont = (text: string) => {
  const [handle] = useState(() => (text ? delayRender("Loading emojis") : null));
  useEffect(() => {
    if (!text) return;
    void document.fonts.load('100px "Noto Color Emoji"', text).finally(() => { if (handle !== null) continueRender(handle); });
  }, [text, handle]);
};

const EmojiAbove: React.FC<{ emoji: string; start: number }> = ({ emoji, start }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: frame - Math.round(start * fps), fps, config: { damping: 11, stiffness: 200 } });
  return <div style={{ position: "absolute", bottom: "100%", left: 0, right: 0, textAlign: "center", paddingBottom: 18, fontFamily: '"Noto Color Emoji"', fontSize: 130, lineHeight: 1.1, transform: `scale(${pop})` }}>{emoji}</div>;
};

const Captions: React.FC<{ t: Template; p: ReelProps }> = ({ t, p }) => {
  const frame = useCurrentFrame();
  const { fps, height, width } = useVideoConfig();
  const side = Math.max(80, (width - 1400) / 2);
  const now = frame / fps;
  const page = toPages(p.words, t.wordsPerPage).find((x) => now >= x.start && now < x.end);
  if (!page) return null;
  const emoji = page.words.filter((w) => w.emoji && now >= w.start).pop();
  const pop = spring({ frame: frame - Math.round(page.start * fps), fps, config: { damping: 14, stiffness: 220 } });
  return (
    <div style={{ position: "absolute", left: side, right: side, top: height * t.captionY, transform: `translateY(-50%) scale(${0.86 + 0.14 * pop})`, display: "flex", justifyContent: "center" }}>
      {emoji && <EmojiAbove key={emoji.start} emoji={emoji.emoji!} start={emoji.start} />}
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
  const { fps, height } = useVideoConfig();
  const inn = spring({ frame, fps, config: { damping: 16 } });
  const out = interpolate(frame, [fps * 2.6, fps * 3], [1, 0], clamp);
  const label = { none: null, stamp: "MYTH OR FACT?", counter: "QUICK TIPS", steps: "STEP BY STEP", question: "YOU ASKED" }[t.overlay];
  if (out === 0 || !p.title.trim()) return null;
  return (
    <div style={{ position: "absolute", top: Math.round(height * 0.109375), left: 80, right: 80, opacity: out, transform: `translateY(${(1 - inn) * -80}px)`, fontFamily: FONT, textAlign: "center" }}>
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
  const { fps } = useVideoConfig();
  const { words, pace, typed, durationInSeconds, cuts } = source;
  const tl = useMemo(() => buildTimeline({ words, pace, typed, durationInSeconds, cuts }), [words, pace, typed, durationInSeconds, cuts]);
  const p = { ...source, words: tl.words };
  useEmojiFont(words.map((w) => w.emoji ?? "").join(""));
  const inserts = placeInserts(source, tl, fps);
  const logo = p.logoId ? p.media?.[p.logoId] : undefined;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0B1220" }}>
      <Footage t={t} p={p} segments={tl.segments} />
      {inserts.map((x) => <Sequence key={x.id} from={x.from} durationInFrames={x.frames} premountFor={20}><InsertView src={x.src} kind={x.kind} frames={x.frames} /></Sequence>)}
      {p.joins === "flash" && <Flashes segments={tl.segments} />}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,.42), transparent 34%, transparent 55%, rgba(0,0,0,.45))" }} />
      <Title t={t} p={p} />
      <Captions t={t} p={p} />
      {logo?.kind === "image" && <Img src={resolve(logo.src)} style={{ position: "absolute", top: 56, right: 56, maxWidth: 200, maxHeight: 110, objectFit: "contain" }} />}
      <Progress t={t} />
      <Sounds p={p} tl={tl} inserts={inserts} />
    </AbsoluteFill>
  );
};
