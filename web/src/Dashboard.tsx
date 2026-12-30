import { useRef, useState } from "react";
import { chooseTeam, chosenTeam } from "./Teams";
import { api, go, useLoad, type Me, type Project, type Team } from "./api";

export const length = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;

const Upload = ({ me, refreshMe, team }: { team?: Team; me: Me; refreshMe: () => void }) => {
  const [file, setFile] = useState<File>();
  const [over, setOver] = useState(false);
  const [ok, setOk] = useState(false);
  const [terms, setTerms] = useState(me.dictionary.join(", "));
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const xhr = useRef<XMLHttpRequest>(null);

  const choose = (f?: File) => {
    if (!f) return;
    setError("");
    if (f.size > 2 * 1024 ** 3) return setError("This file is larger than 2 GB. Please choose a smaller one.");
    // Checking the length here saves a long upload that would be refused.
    const v = document.createElement("video");
    v.preload = "metadata";
    const url = URL.createObjectURL(f);
    const done = () => { v.onerror = null; v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); };
    v.onloadedmetadata = () => { const { duration } = v; done(); if (duration > 300.5 && duration !== Infinity) { setFile(undefined); setError("This video is longer than 5 minutes. Please trim it and try again."); } };
    v.onerror = done;
    v.src = url;
    setFile(f);
  };
  const send = async () => {
    setError("");
    setProgress(0);
    try { await api("PUT", "/api/dictionary", { terms: terms.split(/[,\n]/).map((t) => t.trim()).filter(Boolean).slice(0, 200) }); refreshMe(); }
    catch (e: any) { setProgress(undefined); return setError(e.message); }
    const form = new FormData();
    form.set("permission", "yes"); // fields must come before the file
    if (team) form.set("team", team.id);
    form.set("file", file!);
    const x = (xhr.current = new XMLHttpRequest());
    const fail = (m: string) => { setProgress(undefined); setError(m); };
    x.upload.onprogress = (e) => setProgress(e.loaded / e.total);
    x.onerror = () => fail("The upload stopped. Check your connection and try again.");
    x.onabort = () => setProgress(undefined);
    x.onload = () => { const r = JSON.parse(x.responseText || "{}"); if (x.status === 200) go(`/video/${r.id}`); else fail(r.message ?? "The upload did not work. Please try again."); };
    x.open("POST", "/api/projects");
    x.send(form);
  };
  return (
    <section className={`drop ${over ? "over" : ""}`} aria-label="Upload a video"
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (progress === undefined) choose(e.dataTransfer.files[0]); }}>
      <input ref={input} type="file" accept="video/*,.mov,.mkv" hidden onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} data-testid="file" />
      {!file ? (<>
        <h2>Drop a video here</h2>
        <p className="soft">With or without someone speaking. Up to 5 minutes and 2 GB.</p>
        <button className="btn main" onClick={() => input.current?.click()}>Choose a video</button>
      </>) : progress !== undefined ? (<>
        <h2>Uploading {file.name}</h2>
        <div className="bar" style={{ width: "min(360px, 100%)" }} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${progress * 100}%` }} /></div>
        <p className="soft">{progress < 1 ? `${Math.round(progress * 100)}%. Keep this page open.` : "Finishing"}</p>
        <button className="btn" onClick={() => xhr.current?.abort()}>Cancel</button>
      </>) : (
        <div className="stack" style={{ width: "min(440px, 100%)", textAlign: "left" }}>
          <div className="row spread"><strong style={{ overflowWrap: "anywhere" }}>{file.name}</strong><button className="btn plain" onClick={() => input.current?.click()}>Change</button></div>
          <label className="field">Names and terms to spell correctly
            <input value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="atorvastatin, Dr. Okafor" />
            <span className="hint">Optional. Separate them with commas. English speech only for now.</span></label>
          <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have permission to use this video, including from any patient who can be recognised in it.</label>
          <button className="btn main" disabled={!ok} onClick={send}>Upload video</button>
          <p className="soft small">Uploading is free. You pay credits when you pick a template.{team ? ` Everyone in ${team.name} will see this video.` : ""}</p>
        </div>
      )}
      {error && <p className="note bad" role="alert">{error}</p>}
    </section>
  );
};

export const Dashboard = ({ me, refreshMe }: { me: Me; refreshMe: () => void }) => {
  const { data, error } = useLoad<(Project & { edits: number })[]>("/api/projects", (d) => d.some((p) => p.status === "preparing"));
  const { data: teams } = useLoad<Team[]>("/api/teams");
  const [place, setPlace] = useState(chosenTeam);
  const team = teams?.find((t) => t.id === place);
  const shown = teams && data?.filter((p) => (p.team?.id ?? "") === (team?.id ?? ""));
  return (
    <main className="page">
      <div className="row spread"><h1>Make a new reel</h1>
        {!!teams?.length && <label className="field">Workspace<select value={team?.id ?? ""} onChange={(e) => { setPlace(e.target.value); chooseTeam(e.target.value); }}><option value="">Personal</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}</div>
      {teams && <Upload me={me} refreshMe={refreshMe} team={team} />}
      <section className="stack">
        <h2 style={{ overflowWrap: "anywhere" }}>{team ? `Videos in ${team.name}` : "Your videos"}</h2>
        {error && !data && <p className="note bad">{error.message}</p>}
        {shown?.length === 0 && <p className="soft">{team ? "Videos anyone in the team uploads will appear here." : "Videos you upload will appear here."}</p>}
        <div className="grid">
          {shown?.map((p) => (
            <a key={p.id} className="tile" href={`/video/${p.id}`} onClick={(e) => { e.preventDefault(); go(`/video/${p.id}`); }}>
              {p.thumb ? <img className="frame thumb" src={p.thumb} alt="" /> : <div className="frame thumb small">{p.status === "failed" ? "Could not prepare" : "Preparing"}</div>}
              <div><strong style={{ overflowWrap: "anywhere" }}>{p.title}</strong><div className="soft small">{p.status === "ready" ? `${length(p.duration)}, ${p.edits} ${p.edits === 1 ? "reel" : "reels"}` : p.status === "failed" ? "Failed" : "Preparing"}</div></div>
            </a>
          ))}
        </div>
      </section>
    </main>
  );
};
