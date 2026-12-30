import { Player, type PlayerRef } from "@remotion/player";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Reel } from "../../src/Reel";
import { getTemplate } from "../../src/templates";
import { addEmojis, EMOJIS } from "../../src/emoji";
import { LIBRARY } from "../../src/library";
import { buildTimeline, findSlips, FPS, SIZES, wordsFromText } from "../../src/timing";
import type { CaptionStyle, EditSettings, Format, Media, Pace, Range, Word } from "../../src/types";
import { api, go, useLoad, type Edit, type Me, type Preset, type Project, type Share, type Team } from "./api";
import { AddFile, FileRow, useAssets, type Asset } from "./Assets";
import { Strip } from "./Strip";

type Full = Edit & { project: Project };
const working = (e: Edit) => e.status === "processing" || e.export.status === "queued" || e.export.status === "rendering";

export const Editor = ({ id, me, refreshMe }: { id: string; me: Me; refreshMe: () => Promise<unknown> }) => {
  const { data, error, reload } = useLoad<Full>(`/api/edits/${id}`, working);
  if (error?.code === "not_found" || error?.code === "invalid") return <main className="page"><h1>Reel not found</h1><p><a href="/">Back to your videos</a></p></main>;
  if (!data) return <main className="page"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;
  const back = <button className="btn plain" onClick={() => go(`/video/${data.project.id}`)}>Back to video</button>;
  if (data.status === "processing") return <main className="page narrow"><div className="card stack" role="status"><h1>Editing your video</h1><p className="soft">{data.project.hasAudio ? "Listening to the speech, then adding captions, zooms and effects." : "Adding zooms and effects."} You can leave this page and come back.</p></div><div>{back}</div></main>;
  if (data.status === "failed") return <main className="page narrow"><h1>This edit did not work</h1><p className="note bad" role="alert">{data.failure}</p><div>{back}</div></main>;
  return <Ready key={data.id} edit={data} reload={reload} back={back} me={me} refreshMe={refreshMe} />;
};

const TABS = { captions: "Captions", style: "Style", cut: "Cut", media: "Media", sound: "Sound", history: "History" };

/** Undo and redo. Quick changes to the same thing, such as typing, count as one step. */
const useHistory = (first: EditSettings) => {
  const [h, setH] = useState({ past: [] as EditSettings[], now: first, next: [] as EditSettings[] });
  const last = useRef({ key: "", at: 0 });
  /** `step` keeps this change apart from the ones around it, so undo takes back only this. */
  const set = (patch: Partial<EditSettings>, step = false) => {
    const key = step ? "" : Object.keys(patch).join(), at = Date.now();
    const same = !!key && key === last.current.key && at - last.current.at < 700;
    last.current = { key, at };
    setH((s) => ({ past: same && s.past.length ? s.past : [...s.past.slice(-99), s.now], now: { ...s.now, ...patch }, next: [] }));
  };
  const undo = () => { last.current.key = ""; setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], next: [s.now, ...s.next] } : s)); };
  const redo = () => { last.current.key = ""; setH((s) => (s.next.length ? { past: [...s.past, s.now], now: s.next[0], next: s.next.slice(1) } : s)); };
  return { settings: h.now, set, undo, redo, canUndo: h.past.length > 0, canRedo: h.next.length > 0 };
};

const Ready = ({ edit, reload, back, me, refreshMe }: { me: Me; refreshMe: () => Promise<unknown>; edit: Full; reload: () => Promise<Full | undefined>; back: React.ReactNode }) => {
  const { project } = edit;
  const template = getTemplate(edit.templateId);
  const { settings, set, undo, redo, canUndo, canRedo } = useHistory(edit.settings);
  const [saved, setSaved] = useState(edit.settings);
  const [version, setVersion] = useState(edit.version);
  const dirty = settings !== saved;
  const [tab, setTab] = useState<keyof typeof TABS>("captions");
  const assets = useAssets(project.team?.id);
  const [note, setNote] = useState<{ bad?: boolean; text: string }>();
  const [wantFile, setWantFile] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const player = useRef<PlayerRef>(null);
  const { preview, clean } = useRef(project).current; // a refreshed link must not restart the player

  const change = (patch: Partial<EditSettings>, step?: boolean) => { set(patch, step); setNote(undefined); };
  const style = (patch: Partial<CaptionStyle>) => change({ style: { ...settings.style, ...patch } });
  const timeline = useMemo(() => buildTimeline({ ...settings, durationInSeconds: project.duration }), [settings.words, settings.pace, settings.typed, settings.cuts, project.duration]);
  const full = (url: string) => new URL(url, location.href).href;
  const media = useMemo<Media>(() => Object.fromEntries((assets.data ?? []).filter((a) => a.status === "ready").map((a) => [a.id, { src: full(a.src!), kind: a.kind, duration: a.duration ?? undefined }])), [assets.data]);
  const inputProps = useMemo(() => ({ ...settings, templateId: edit.templateId, src: full(preview!), cleanSrc: clean ? full(clean) : undefined, soundBase: full("/sounds/"), media, sourceWidth: project.width, sourceHeight: project.height, durationInSeconds: project.duration }), [settings, media]);
  const here = () => timeline.back((player.current?.getCurrentFrame() ?? 0) / FPS);
  const size = SIZES[settings.format ?? "9:16"];
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).matches("input:not([type=range], [type=checkbox]), textarea")) return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, [dirty]);

  const save = async () => {
    if (!dirty) return true;
    const sent = settings;
    try {
      const r = await api("PUT", `/api/edits/${edit.id}`, { version, settings: sent });
      setVersion(r.version);
      setSaved(sent);
      return true;
    } catch (e: any) { setNote({ bad: true, text: e.message }); return false; }
  };
  const act = async (f: () => Promise<void>) => { setBusy(true); setNote(undefined); try { await f(); } catch (e: any) { setNote({ bad: true, text: e.message }); } setBusy(false); };
  const download = useCallback(() => { location.href = `/api/edits/${edit.id}/download`; }, [edit.id]);
  const onDownload = () => act(async () => {
    if (!(await save())) return;
    const now = await reload();
    if (now?.export.current) return download();
    await api("POST", `/api/edits/${edit.id}/export`);
    setWantFile(true);
    await reload();
  });
  useEffect(() => { // start the download as soon as the file asked for is ready
    if (!wantFile || dirty) return;
    if (edit.export.current && edit.version === version) { setWantFile(false); download(); }
    if (edit.export.status === "failed") { setWantFile(false); setNote({ bad: true, text: "The video could not be made. Press Download to try again. You will not be charged." }); }
  }, [edit, wantFile, dirty, version, download]);

  const making = !dirty && ["queued", "rendering"].includes(edit.export.status);
  return (
    <main className="page">
      <div className="row spread">
        <div className="row">{back}<h1 style={{ fontSize: 22, overflowWrap: "anywhere" }}>{project.title}</h1></div>
        <div className="row">
          <button className="btn plain" disabled={!canUndo} onClick={undo}>Undo</button>
          <button className="btn plain" disabled={!canRedo} onClick={redo}>Redo</button>
          <span className="soft small" role="status">{dirty ? "Unsaved changes" : "Saved"}</span>
          <button className="btn" disabled={!dirty || busy} onClick={() => act(async () => { if (await save()) await reload(); })}>Save</button>
          <button className="btn" disabled={busy} onClick={() => act(async () => { if (await save()) { await reload(); setSharing(true); } })}>Share</button>
          <button className="btn main" disabled={busy || (wantFile && making)} onClick={onDownload}>{wantFile && making ? `Making video ${Math.round(edit.export.progress * 100)}%` : "Download"}</button>
        </div>
      </div>
      {note && <p className={`note ${note.bad ? "bad" : ""}`} role="alert">{note.text}</p>}
      {making && !wantFile && <div className="stack small soft"><span>Your video file is being made. You can keep editing.</span><div className="bar"><div style={{ width: `${edit.export.progress * 100}%` }} /></div></div>}
      <div className="editor">
        <div className="stage stack">
          <div className="stage-box">
            <Player ref={player} component={Reel} inputProps={inputProps} durationInFrames={Math.max(1, timeline.frames)} fps={FPS} compositionWidth={size.width} compositionHeight={size.height} controls acknowledgeRemotionLicense style={{ width: "100%" }} />
          </div>
          <p className="soft small">{template.name} template. {(timeline.frames / FPS).toFixed(1)} seconds{timeline.frames < project.duration * FPS - 2 ? `, cut from ${project.duration.toFixed(1)}` : ""}.</p>
        </div>
        <div className="card stack">
          <div className="tabs" role="tablist">
            {(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{TABS[t]}</button>)}
          </div>
          {tab === "captions" ? <Captions settings={settings} change={change} duration={project.duration} hasAudio={project.hasAudio} seek={(w) => {
            if (w.cut) return;
            player.current?.pause();
            player.current?.seekTo(Math.min(timeline.frames - 1, Math.ceil(timeline.move(w.start) * FPS)));
          }} /> : tab === "cut" ? <Cuts settings={settings} change={change} here={here} duration={project.duration} />
            : tab === "media" ? <MediaTab settings={settings} change={change} here={here} assets={assets.data ?? []} reload={assets.reload} />
            : tab === "sound" ? <SoundTab settings={settings} change={change} assets={assets.data ?? []} reload={assets.reload} canClean={!!clean} />
            : tab === "history" ? <HistoryTab id={edit.id} version={version} restore={(x) => change(x)} /> : (<>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ padding: 0, marginBottom: 6 }}>Video size</legend><div className="row">{(Object.keys(SIZES) as Format[]).map((f) => <button key={f} className="btn" aria-pressed={(settings.format ?? "9:16") === f} onClick={() => change({ format: f })}>{f}</button>)}</div><span className="hint">{{ "9:16": "Reels, TikTok and Shorts", "4:5": "Instagram feed", "1:1": "Square posts", "16:9": "YouTube and websites" }[settings.format ?? "9:16"]}</span></fieldset>
            <label className="field">Title at the start<input value={settings.title} maxLength={120} onChange={(e) => change({ title: e.target.value })} /><span className="hint">Leave empty for no title</span></label>
            <label className="field">Caption size<input type="range" min={36} max={130} value={settings.style.size ?? template.font.size} onChange={(e) => style({ size: +e.target.value })} /></label>
            <label className="field">Caption height<input type="range" min={10} max={90} value={100 - Math.round((settings.style.y ?? template.captionY) * 100)} onChange={(e) => style({ y: (100 - +e.target.value) / 100 })} /></label>
            <div className="row">
              <label className="field">Text colour<input type="color" value={settings.style.textColor ?? template.colors.text} onChange={(e) => style({ textColor: e.target.value })} /></label>
              <label className="field">Highlight colour<input type="color" value={settings.style.activeColor ?? template.colors.active} onChange={(e) => style({ activeColor: e.target.value })} /></label>
            </div>
            <label className="check"><input type="checkbox" checked={settings.style.uppercase ?? template.font.uppercase} onChange={(e) => style({ uppercase: e.target.checked })} />Capital letters</label>
            {settings.logoId && <label className="check"><input type="checkbox" checked onChange={() => change({ logoId: null })} />Show my logo</label>}
            <Presets me={me} refreshMe={refreshMe} style={settings.style} use={(s) => change({ style: s })} />
            {project.team && <TeamStyles id={project.team.id} style={settings.style} use={(s) => change({ style: s })} />}
            <div><button className="btn" onClick={() => change({ style: {} })}>Reset to template style</button></div>
          </>)}
        </div>
      </div>
      <Strip settings={settings} timeline={timeline} media={media} player={player} templateId={edit.templateId} change={change} />
      {sharing && <ShareBox edit={edit} close={() => { setSharing(false); void reload(); }} />}
    </main>
  );
};

const Captions = ({ settings, change, duration, hasAudio, seek }: { settings: EditSettings; change: (p: Partial<EditSettings>, step?: boolean) => void; duration: number; hasAudio: boolean; seek: (w: Word) => void }) => {
  const [at, setAt] = useState<number>();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const { words } = settings;
  const w = at === undefined ? undefined : words[at];
  const edit = (patch: Partial<Word>) => change({ words: words.map((x, i) => (i === at ? { ...x, ...patch } : x)) });
  const lastWord = !!w && !w.cut && words.filter((x) => !x.cut).length === 1;
  if (typing || !words.length) return (<>
    {!words.length && !typing && <p className="note">{hasAudio ? "We did not hear any speech in this video." : "This video has no sound."} Type captions if you want them.</p>}
    <label className="field">Your captions<textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Red blood cells carry oxygen around your body." /><span className="hint">They are spread evenly from the start of the video.</span></label>
    <div className="row"><button className="btn main" disabled={!text.trim()} onClick={() => { change({ words: wordsFromText(text, duration), typed: true }); setTyping(false); setAt(undefined); }}>Add captions</button>{words.length > 0 && <button className="btn" onClick={() => setTyping(false)}>Cancel</button>}</div>
  </>);
  const slips = settings.typed ? [] : findSlips(words);
  return (<>
    {slips.length > 0 && <div className="note row spread"><span>Found {slips.length} filler or repeated {slips.length === 1 ? "word" : "words"}: {slips.slice(0, 6).map((i) => words[i].text).join(", ")}{slips.length > 6 ? " and more" : ""}</span><button className="btn" onClick={() => change({ words: words.map((x, i) => (slips.includes(i) ? { ...x, cut: true } : x)) })}>Cut them</button></div>}
    <p className="soft small">{settings.typed ? "Select a word to change it." : "Select a word to fix it, highlight it, or cut it out of the video."}</p>
    <div className="row"><button className="btn" onClick={() => change({ words: addEmojis(words) })}>Add emojis</button>{words.some((x) => x.emoji) && <button className="btn plain" onClick={() => change({ words: words.map(({ emoji, ...x }) => x) })}>Remove all emojis</button>}</div>
    <div className="words">{words.map((x, i) => <button key={i} className={`word ${x.key ? "key" : ""} ${x.cut ? "cut" : ""} ${i === at ? "on" : ""}`} aria-pressed={i === at} onClick={() => { setAt(i); seek(x); }}>{x.text}{x.emoji ? ` ${x.emoji}` : ""}</button>)}</div>
    {w && (
      <div className="card stack" style={{ background: "var(--bg)" }}>
        <label className="field">Word<input value={w.text} maxLength={80} onChange={(e) => { if (e.target.value.trim()) edit({ text: e.target.value }); }} /></label>
        <div className="row">
          <button className="btn" onClick={() => edit({ key: !w.key })}>{w.key ? "Remove highlight" : "Highlight"}</button>
          {!settings.typed && <button className="btn" disabled={lastWord} onClick={() => change({ words: words.map((x, i) => (i === at ? { ...x, cut: !x.cut } : x)) }, true)}>{w.cut ? "Put back in video" : "Cut from video"}</button>}
        </div>
        <fieldset className="emojis"><legend>Emoji above this word</legend>{EMOJIS.map((e) => <button key={e} aria-label={e} aria-pressed={w.emoji === e} onClick={() => edit({ emoji: w.emoji === e ? undefined : e })}>{e}</button>)}</fieldset>
      </div>
    )}
    {settings.typed ? <div><button className="btn" onClick={() => { setText(words.map((x) => x.text).join(" ")); setTyping(true); }}>Retype captions</button></div> : (
      <label className="field">Remove silences<select value={settings.pace} onChange={(e) => change({ pace: e.target.value as Pace })}><option value="off">Keep all silences</option><option value="natural">Natural: only long pauses</option><option value="fast">Fast: shorter pauses too</option><option value="extra-fast">Extra fast: almost every pause</option></select></label>
    )}
  </>);
};

const TeamStyles = ({ id, style, use }: { id: string; style: CaptionStyle; use: (s: CaptionStyle) => void }) => {
  const { data, reload } = useLoad<Team[]>("/api/teams");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const team = data?.find((t) => t.id === id);
  const act = async (f: () => Promise<unknown>) => { setError(""); try { await f(); await reload(); setName(""); } catch (e: any) { setError(e.message); } };
  if (!team) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <strong className="small">Styles shared in {team.name}</strong>
      {team.presets.map((p) => <div key={p.id} className="row spread"><span className="cutoff">{p.name}</span><span><button className="btn" aria-label={`Use team style ${p.name}`} onClick={() => use(p.style)}>Use</button><button className="btn plain danger" aria-label={`Delete team style ${p.name}`} onClick={() => confirm(`Delete ${p.name} for the whole team?`) && act(() => api("DELETE", `/api/teams/${id}/presets/${p.id}`))}>Delete</button></span></div>)}
      <div className="row" style={{ alignItems: "end" }}><label className="field" style={{ flex: 1 }}>Name this team style<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label><button className="btn" disabled={!name.trim()} onClick={() => act(() => api("POST", `/api/teams/${id}/presets`, { name: name.trim(), style }))}>Share style</button></div>
      {error && <p className="note bad small" role="alert">{error}</p>}
    </div>
  );
};

const Presets = ({ me, refreshMe, style, use }: { me: Me; refreshMe: () => Promise<unknown>; style: CaptionStyle; use: (s: CaptionStyle) => void }) => {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const save = async (presets: Preset[]) => { setError(""); try { await api("PUT", "/api/presets", { presets }); await refreshMe(); setName(""); } catch (e: any) { setError(e.message); } };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <strong className="small">Saved styles</strong>
      {me.presets.map((p) => <div key={p.id} className="row spread"><span className="cutoff">{p.name}</span><span><button className="btn" aria-label={`Use ${p.name}`} onClick={() => use(p.style)}>Use</button><button className="btn plain danger" aria-label={`Delete ${p.name}`} onClick={() => save(me.presets.filter((x) => x.id !== p.id))}>Delete</button></span></div>)}
      <div className="row" style={{ alignItems: "end" }}><label className="field" style={{ flex: 1 }}>Name this style<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label><button className="btn" disabled={!name.trim() || me.presets.length >= 30} onClick={() => save([...me.presets, { id: crypto.randomUUID(), name: name.trim(), style }])}>Save style</button></div>
      {error && <p className="note bad small" role="alert">{error}</p>}
    </div>
  );
};

type TabProps = { settings: EditSettings; change: (p: Partial<EditSettings>, step?: boolean) => void };
const time = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

const Cuts = ({ settings, change, here, duration }: TabProps & { here: () => number; duration: number }) => {
  const [from, setFrom] = useState<number>();
  const cuts = settings.cuts ?? [];
  const add = (r: Range) => { if (r.end - r.start > 0.05) change({ cuts: [...cuts, { start: +r.start.toFixed(3), end: +r.end.toFixed(3) }] }, true); setFrom(undefined); };
  return (<>
    <p className="soft small">Pause the video where you want to cut, then choose what to remove.</p>
    <div className="row">
      <button className="btn" onClick={() => add({ start: 0, end: here() })}>Remove everything before</button>
      <button className="btn" onClick={() => add({ start: here(), end: duration })}>Remove everything after</button>
    </div>
    <div className="row">
      {from === undefined ? <button className="btn" onClick={() => setFrom(here())}>Start a cut here</button>
        : <><button className="btn main" onClick={() => { const h = here(); add({ start: Math.min(from, h), end: Math.max(from, h) }); }}>End the cut here</button><button className="btn plain" onClick={() => setFrom(undefined)}>Cancel</button><span className="small">Starts at {time(from)} of your upload</span></>}
    </div>
    {cuts.length > 0 && <div className="stack" style={{ gap: 4 }}><strong className="small">Removed sections</strong>{cuts.map((c, i) => <div key={i} className="row spread small"><span>{time(c.start)} to {time(c.end)} of your upload</span><button className="btn plain" onClick={() => change({ cuts: cuts.filter((_, k) => k !== i) })}>Put back</button></div>)}</div>}
    <label className="field">Where parts join<select value={settings.joins ?? "none"} onChange={(e) => change({ joins: e.target.value as "none" })}><option value="none">Straight cut</option><option value="zoom">Slight zoom, hides jumps</option><option value="flash">White flash</option></select></label>
  </>);
};

const MediaTab = ({ settings, change, here, assets, reload }: TabProps & { here: () => number; assets: Asset[]; reload: () => void }) => {
  const inserts = settings.inserts ?? [];
  const name = (id: string) => assets.find((a) => a.id === id)?.name ?? "Deleted file";
  const edit = (id: string, patch: object) => change({ inserts: inserts.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  return (<>
    <p className="soft small">Pause the video where an image or clip should appear, then add it. Your sound keeps playing underneath.</p>
    {inserts.map((x) => (
      <div key={x.id} className="card stack" style={{ background: "var(--bg)", gap: 10 }}>
        <div className="row spread"><strong className="cutoff">{name(x.assetId)}</strong><button className="btn plain danger" onClick={() => change({ inserts: inserts.filter((y) => y.id !== x.id) }, true)}>Remove</button></div>
        <label className="field">Shown for {x.duration.toFixed(1)} seconds<input type="range" min={0.5} max={Math.min(15, assets.find((a) => a.id === x.assetId)?.duration ?? 15)} step={0.1} value={x.duration} onChange={(e) => edit(x.id, { duration: +e.target.value })} /></label>
        <div><button className="btn" onClick={() => edit(x.id, { start: here() })}>Move to where the video is paused</button></div>
      </div>
    ))}
    <strong className="small">Your images and clips</strong>
    {assets.filter((a) => a.kind !== "audio").map((a) => <FileRow key={a.id} a={a} reload={reload}><button className="btn" onClick={() => change({ inserts: [...inserts, { id: crypto.randomUUID(), assetId: a.id, start: here(), duration: Math.min(3, a.duration ?? 3) }] }, true)}>Add here</button></FileRow>)}
    <AddFile type="visual" label="Upload an image or clip" added={reload} />
  </>);
};

const SoundTab = ({ settings, change, assets, reload, canClean }: TabProps & { assets: Asset[]; reload: () => void; canClean: boolean }) => (<>
  <label className="check"><input type="checkbox" disabled={!canClean} checked={!!settings.clean && canClean} onChange={(e) => change({ clean: e.target.checked })} /><span>Remove background noise and even out the volume{!canClean && <span className="soft small"><br />This video has no sound to clean.</span>}</span></label>
  <label className="check"><input type="checkbox" checked={!!settings.sounds} onChange={(e) => change({ sounds: e.target.checked })} />Sound effects on highlighted words and images</label>
  <strong className="small">Background music</strong>
  {settings.music && <div className="card stack" style={{ background: "var(--bg)", gap: 10 }}>
    <div className="row spread"><strong className="cutoff">{LIBRARY.find((t) => t.id === settings.music!.assetId)?.name ?? assets.find((a) => a.id === settings.music!.assetId)?.name ?? "Deleted file"}</strong><button className="btn plain danger" onClick={() => change({ music: null })}>Remove</button></div>
    <label className="field">Music volume<input type="range" min={0} max={1} step={0.05} value={settings.music.volume} onChange={(e) => change({ music: { ...settings.music!, volume: +e.target.value } })} /><span className="hint">It gets quieter while someone speaks.</span></label>
  </div>}
  {LIBRARY.map((t) => <div key={t.id} className="file"><span style={{ width: 70 }}>{t.name}</span><audio controls preload="none" src={`/sounds/${t.id}.m4a`} style={{ flex: 1, minWidth: 0, height: 40 }} /><button className="btn" aria-label={`Use ${t.name}`} onClick={() => change({ music: { assetId: t.id, volume: settings.music?.volume ?? 0.5 } })}>Use</button></div>)}
  {assets.filter((a) => a.kind === "audio" || a.status !== "ready").map((a) => <FileRow key={a.id} a={a} reload={reload}><button className="btn" onClick={() => change({ music: { assetId: a.id, volume: settings.music?.volume ?? 0.5 } })}>Use</button></FileRow>)}
  <AddFile type="audio" label="Upload music" added={reload} />
</>);

const HistoryTab = ({ id, version, restore }: { id: string; version: number; restore: (s: EditSettings) => void }) => {
  const { data, error, reload } = useLoad<{ version: number; settings: EditSettings; createdAt: string }[]>(`/api/edits/${id}/versions`);
  useEffect(() => { void reload(); }, [version]);
  if (error) return <p className="note bad">{error.message}</p>;
  const blank: Partial<EditSettings> = { format: undefined, cuts: undefined, inserts: undefined, music: undefined, clean: undefined, sounds: undefined, joins: undefined, logoId: undefined };
  return (<>
    <p className="soft small">Every save is kept, up to the last 50. Going back does not lose anything: it becomes a new version when you save.</p>
    {data?.map((v) => <div key={v.version} className="row spread"><span>{v.version === 1 ? "First edit" : `Version ${v.version}`}<span className="soft small"> {new Date(v.createdAt).toLocaleString()}</span></span>{v.version === version ? <span className="soft small">Saved version</span> : <button className="btn" onClick={() => restore({ ...blank, ...v.settings })}>Go back to this</button>}</div>)}
  </>);
};

const ShareBox = ({ edit, close }: { edit: Edit; close: () => void }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const [share, setShare] = useState<Share | null>(edit.share);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const set = async (enabled: boolean, allowDownload: boolean) => { setError(""); setCopied(false); try { setShare(await api("PUT", `/api/edits/${edit.id}/share`, { enabled, allowDownload })); } catch (e: any) { setError(e.message); } };
  const copy = async () => { try { await navigator.clipboard.writeText(share!.url); setCopied(true); } catch { setError("Select the link and copy it."); } };
  return (
    <dialog ref={ref} onClose={close} aria-labelledby="share-title">
      <div className="stack">
        <h2 id="share-title">Share a preview</h2>
        <p className="soft">Anyone with the link can watch the finished reel, without an account. They cannot change it or see parts you cut out.</p>
        {share?.enabled ? (<>
          <label className="field">Preview link<input readOnly value={share.url} onFocus={(e) => e.target.select()} /></label>
          <div className="row"><button className="btn main" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button><a className="btn" href={share.url} target="_blank" rel="noreferrer">Open</a></div>
          <label className="check"><input type="checkbox" checked={share.allowDownload} onChange={(e) => set(true, e.target.checked)} />Show a download button to viewers</label>
          <div><button className="btn danger" onClick={() => set(false, share.allowDownload)}>Turn link off</button></div>
        </>) : <div><button className="btn main" onClick={() => set(true, false)}>Create link</button></div>}
        {error && <p className="note bad" role="alert">{error}</p>}
        <div><button className="btn" onClick={() => ref.current?.close()}>Done</button></div>
      </div>
    </dialog>
  );
};
