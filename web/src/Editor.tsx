import { Player, type PlayerRef } from "@remotion/player";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Reel } from "../../src/Reel";
import { getTemplate } from "../../src/templates";
import { buildTimeline, FPS, wordsFromText } from "../../src/timing";
import type { CaptionStyle, EditSettings, Pace, Word } from "../../src/types";
import { api, go, useLoad, type Edit, type Project, type Share } from "./api";

type Full = Edit & { project: Project };
const working = (e: Edit) => e.status === "processing" || e.export.status === "queued" || e.export.status === "rendering";

export const Editor = ({ id }: { id: string }) => {
  const { data, error, reload } = useLoad<Full>(`/api/edits/${id}`, working);
  if (error?.code === "not_found" || error?.code === "invalid") return <main className="page"><h1>Reel not found</h1><p><a href="/">Back to your videos</a></p></main>;
  if (!data) return <main className="page"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;
  const back = <button className="btn plain" onClick={() => go(`/video/${data.project.id}`)}>Back to video</button>;
  if (data.status === "processing") return <main className="page narrow"><div className="card stack" role="status"><h1>Editing your video</h1><p className="soft">{data.project.hasAudio ? "Listening to the speech, then adding captions, zooms and effects." : "Adding zooms and effects."} You can leave this page and come back.</p></div><div>{back}</div></main>;
  if (data.status === "failed") return <main className="page narrow"><h1>This edit did not work</h1><p className="note bad" role="alert">{data.failure}</p><div>{back}</div></main>;
  return <Ready key={data.id} edit={data} reload={reload} back={back} />;
};

const Ready = ({ edit, reload, back }: { edit: Full; reload: () => Promise<Full | undefined>; back: React.ReactNode }) => {
  const { project } = edit;
  const template = getTemplate(edit.templateId);
  const [settings, setSettings] = useState<EditSettings>(edit.settings);
  const [version, setVersion] = useState(edit.version);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<"captions" | "style">("captions");
  const [note, setNote] = useState<{ bad?: boolean; text: string }>();
  const [wantFile, setWantFile] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const player = useRef<PlayerRef>(null);
  const src = useRef(project.preview!).current; // a refreshed link must not restart the player

  const change = (patch: Partial<EditSettings>) => { setSettings((s) => ({ ...s, ...patch })); setDirty(true); setNote(undefined); };
  const style = (patch: Partial<CaptionStyle>) => change({ style: { ...settings.style, ...patch } });
  const timeline = useMemo(() => buildTimeline({ ...settings, durationInSeconds: project.duration }), [settings.words, settings.pace, settings.typed, project.duration]);
  const inputProps = useMemo(() => ({ ...settings, templateId: edit.templateId, src: new URL(src, location.href).href, sourceWidth: project.width, sourceHeight: project.height, durationInSeconds: project.duration }), [settings]);
  useEffect(() => {
    if (!dirty) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, [dirty]);

  const save = async () => {
    if (!dirty) return true;
    try {
      const r = await api("PUT", `/api/edits/${edit.id}`, { version, settings });
      setVersion(r.version);
      setDirty(false);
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
            <Player ref={player} component={Reel} inputProps={inputProps} durationInFrames={timeline.frames} fps={FPS} compositionWidth={1080} compositionHeight={1920} controls acknowledgeRemotionLicense style={{ width: "100%" }} />
          </div>
          <p className="soft small">{template.name} template. {(timeline.frames / FPS).toFixed(1)} seconds{timeline.frames < project.duration * FPS - 2 ? `, cut from ${project.duration.toFixed(1)}` : ""}.</p>
        </div>
        <div className="card stack">
          <div className="tabs" role="tablist">
            {(["captions", "style"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "captions" ? "Captions" : "Style"}</button>)}
          </div>
          {tab === "captions" ? <Captions settings={settings} change={change} duration={project.duration} hasAudio={project.hasAudio} seek={(w) => {
            const kept = settings.words.filter((x) => !x.cut).indexOf(w);
            if (kept >= 0) { player.current?.pause(); player.current?.seekTo(Math.min(timeline.frames - 1, Math.ceil(timeline.words[kept].start * FPS))); }
          }} /> : (<>
            <label className="field">Title at the start<input value={settings.title} maxLength={120} onChange={(e) => change({ title: e.target.value })} /><span className="hint">Leave empty for no title</span></label>
            <label className="field">Caption size<input type="range" min={36} max={130} value={settings.style.size ?? template.font.size} onChange={(e) => style({ size: +e.target.value })} /></label>
            <label className="field">Caption height<input type="range" min={10} max={90} value={100 - Math.round((settings.style.y ?? template.captionY) * 100)} onChange={(e) => style({ y: (100 - +e.target.value) / 100 })} /></label>
            <div className="row">
              <label className="field">Text colour<input type="color" value={settings.style.textColor ?? template.colors.text} onChange={(e) => style({ textColor: e.target.value })} /></label>
              <label className="field">Highlight colour<input type="color" value={settings.style.activeColor ?? template.colors.active} onChange={(e) => style({ activeColor: e.target.value })} /></label>
            </div>
            <label className="check"><input type="checkbox" checked={settings.style.uppercase ?? template.font.uppercase} onChange={(e) => style({ uppercase: e.target.checked })} />Capital letters</label>
            <div><button className="btn" onClick={() => change({ style: {} })}>Reset to template style</button></div>
          </>)}
        </div>
      </div>
      {sharing && <ShareBox edit={edit} close={() => { setSharing(false); void reload(); }} />}
    </main>
  );
};

const Captions = ({ settings, change, duration, hasAudio, seek }: { settings: EditSettings; change: (p: Partial<EditSettings>) => void; duration: number; hasAudio: boolean; seek: (w: Word) => void }) => {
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
  return (<>
    <p className="soft small">{settings.typed ? "Select a word to change it." : "Select a word to fix it, highlight it, or cut it out of the video."}</p>
    <div className="words">{words.map((x, i) => <button key={i} className={`word ${x.key ? "key" : ""} ${x.cut ? "cut" : ""} ${i === at ? "on" : ""}`} aria-pressed={i === at} onClick={() => { setAt(i); seek(x); }}>{x.text}</button>)}</div>
    {w && (
      <div className="card stack" style={{ background: "var(--bg)" }}>
        <label className="field">Word<input value={w.text} maxLength={80} onChange={(e) => { if (e.target.value.trim()) edit({ text: e.target.value }); }} /></label>
        <div className="row">
          <button className="btn" onClick={() => edit({ key: !w.key })}>{w.key ? "Remove highlight" : "Highlight"}</button>
          {!settings.typed && <button className="btn" disabled={lastWord} onClick={() => edit({ cut: !w.cut })}>{w.cut ? "Put back in video" : "Cut from video"}</button>}
        </div>
      </div>
    )}
    {settings.typed ? <div><button className="btn" onClick={() => { setText(words.map((x) => x.text).join(" ")); setTyping(true); }}>Retype captions</button></div> : (
      <label className="field">Remove silences<select value={settings.pace} onChange={(e) => change({ pace: e.target.value as Pace })}><option value="off">Keep all silences</option><option value="natural">Natural: only long pauses</option><option value="fast">Fast: shorter pauses too</option><option value="extra-fast">Extra fast: almost every pause</option></select></label>
    )}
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
