import type { PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { isLibrary } from "../../src/library";
import { placeInserts } from "../../src/Reel";
import { getTemplate } from "../../src/templates";
import { FPS, toPages, type Timeline } from "../../src/timing";
import type { EditSettings, Media, ReelProps } from "../../src/types";

/** The finished reel from left to right. Click to jump to a moment. */
export const Strip = ({ settings, timeline, media, player, templateId, change }: { change: (p: Partial<EditSettings>, step?: boolean) => void; settings: EditSettings; timeline: Timeline; media: Media; player: RefObject<PlayerRef | null>; templateId: string }) => {
  const head = useRef<HTMLDivElement>(null);
  const total = Math.max(1, timeline.frames);
  useEffect(() => {
    let id = 0;
    const tick = () => { if (head.current && player.current) head.current.style.left = `${(player.current.getCurrentFrame() / total) * 100}%`; id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [total, player]);
  // Drag an image or clip to move it, or its right edge to change how long it shows.
  const [drag, setDrag] = useState<{ id: string; edge: boolean; x: number; by: number }>();
  const moved = useRef(false);
  const start = (e: PointerEvent<HTMLElement>, id: string) => {
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ id, edge: b.right - e.clientX < Math.min(12, b.width / 3), x: e.clientX, by: 0 });
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    if (!drag) return;
    const width = e.currentTarget.parentElement!.getBoundingClientRect().width;
    if (Math.abs(e.clientX - drag.x) > 3) moved.current = true;
    if (moved.current) setDrag({ ...drag, by: Math.round(((e.clientX - drag.x) / width) * total) });
  };
  const place = (i: { id: string; from: number; frames: number; kind: string; duration: number }) => {
    if (drag?.id !== i.id) return i;
    if (!drag.edge) return { ...i, from: Math.max(0, Math.min(total - 15, i.from + drag.by)) };
    const longest = media[(settings.inserts ?? []).find((x) => x.id === i.id)!.assetId]?.duration ?? 15;
    return { ...i, frames: Math.max(15, Math.min(total - i.from, longest * FPS, i.frames + drag.by)) };
  };
  const drop = (i: Parameters<typeof place>[0]) => {
    if (drag && moved.current) {
      const p = place(i);
      const patch = drag.edge ? { duration: +(p.frames / FPS).toFixed(3) } : { start: +timeline.back(p.from / FPS).toFixed(3) };
      change({ inserts: (settings.inserts ?? []).map((x) => (x.id === i.id ? { ...x, ...patch } : x)) }, true);
    }
    setDrag(undefined);
  };
  const at = (from: number, frames: number) => ({ left: `${(from / total) * 100}%`, width: `${(frames / total) * 100}%` });
  let x = 0;
  const parts = timeline.segments.map((s) => { const from = x; x += s.to - s.from; return { from, frames: s.to - s.from }; });
  const inserts = placeInserts({ ...settings, media } as ReelProps, timeline, FPS);
  return (
    <section className="strip" aria-label="Timeline" onClick={(e) => { if (moved.current) { moved.current = false; return; } const b = e.currentTarget.querySelector(".rows")!.getBoundingClientRect(); player.current?.seekTo(Math.max(0, Math.min(total - 1, Math.round(((e.clientX - b.left) / b.width) * total)))); }}>
      <div className="names" aria-hidden="true"><span>Captions</span><span>Media</span><span>Video</span><span>Music</span></div>
      <div className="rows">
        <div>{toPages(timeline.words, getTemplate(templateId).wordsPerPage).map((p) => <span key={p.start} className="c" style={at(p.start * FPS, Math.min(p.end * FPS, total) - p.start * FPS)}>{p.words.map((w) => w.text).join(" ")}</span>)}</div>
        <div>{inserts.map((i) => <span key={i.id} className="i" title="Drag to move. Drag the right edge to change the length." onPointerDown={(e) => start(e, i.id)} onPointerMove={move} onPointerUp={() => drop(i)} onPointerCancel={() => setDrag(undefined)} style={at(place(i).from, place(i).frames)}>{i.kind === "video" ? "Clip" : "Image"}</span>)}</div>
        <div>{parts.map((p) => <span key={p.from} className="v" style={at(p.from, p.frames)} />)}</div>
        <div>{settings.music && (isLibrary(settings.music.assetId) || media[settings.music.assetId]) && <span className="m" style={at(0, total)} />}</div>
        <div ref={head} className="head" />
      </div>
    </section>
  );
};
