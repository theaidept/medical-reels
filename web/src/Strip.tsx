import type { PlayerRef } from "@remotion/player";
import { useEffect, useRef, type RefObject } from "react";
import { placeInserts } from "../../src/Reel";
import { getTemplate } from "../../src/templates";
import { FPS, toPages, type Timeline } from "../../src/timing";
import type { EditSettings, Media, ReelProps } from "../../src/types";

/** The finished reel from left to right. Click to jump to a moment. */
export const Strip = ({ settings, timeline, media, player, templateId }: { settings: EditSettings; timeline: Timeline; media: Media; player: RefObject<PlayerRef | null>; templateId: string }) => {
  const head = useRef<HTMLDivElement>(null);
  const total = Math.max(1, timeline.frames);
  useEffect(() => {
    let id = 0;
    const tick = () => { if (head.current && player.current) head.current.style.left = `${(player.current.getCurrentFrame() / total) * 100}%`; id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [total, player]);
  const at = (from: number, frames: number) => ({ left: `${(from / total) * 100}%`, width: `${(frames / total) * 100}%` });
  let x = 0;
  const parts = timeline.segments.map((s) => { const from = x; x += s.to - s.from; return { from, frames: s.to - s.from }; });
  const inserts = placeInserts({ ...settings, media } as ReelProps, timeline, FPS);
  return (
    <section className="strip" aria-label="Timeline" onClick={(e) => { const b = e.currentTarget.querySelector(".rows")!.getBoundingClientRect(); player.current?.seekTo(Math.max(0, Math.min(total - 1, Math.round(((e.clientX - b.left) / b.width) * total)))); }}>
      <div className="names" aria-hidden="true"><span>Captions</span><span>Media</span><span>Video</span><span>Music</span></div>
      <div className="rows">
        <div>{toPages(timeline.words, getTemplate(templateId).wordsPerPage).map((p) => <span key={p.start} className="c" style={at(p.start * FPS, Math.min(p.end * FPS, total) - p.start * FPS)}>{p.words.map((w) => w.text).join(" ")}</span>)}</div>
        <div>{inserts.map((i) => <span key={i.id} className="i" style={at(i.from, i.frames)}>{i.kind === "video" ? "Clip" : "Image"}</span>)}</div>
        <div>{parts.map((p) => <span key={p.from} className="v" style={at(p.from, p.frames)} />)}</div>
        <div>{settings.music && media[settings.music.assetId] && <span className="m" style={at(0, total)} />}</div>
        <div ref={head} className="head" />
      </div>
    </section>
  );
};
