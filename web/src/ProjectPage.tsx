import { useRef, useState } from "react";
import { api, go, useLoad, type Edit, type Me, type Project, type Team, type TemplateCard } from "./api";
import { length } from "./Dashboard";

type Full = Project & { addedBy: string; canDelete: boolean; edits: Edit[] };

export const ProjectPage = ({ id, me, refreshMe }: { id: string; me: Me; refreshMe: () => Promise<unknown> }) => {
  const { data: teams } = useLoad<Team[]>("/api/teams");
  const { data: p, error, reload } = useLoad<Full>(`/api/projects/${id}`, (d) => d.status === "preparing" || d.edits.some((e) => e.status === "processing"));
  const { data: templates } = useLoad<TemplateCard[]>("/api/templates");
  const [picked, setPicked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<string>(undefined);
  if (error?.code === "not_found" || error?.code === "invalid") return <main className="page"><h1>Video not found</h1><p><a href="/">Back to your videos</a></p></main>;
  if (!p) return <main className="page"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;

  const t = templates?.find((x) => x.id === picked);
  const start = async () => {
    if (!t) return;
    setBusy(true);
    setProblem("");
    // The same id is reused if the request has to be sent again, so it can only be charged once.
    request.current ??= crypto.randomUUID();
    try {
      const { id: edit } = await api("POST", `/api/projects/${id}/edits`, { templateId: t.id, credits: t.credits, requestId: request.current });
      request.current = undefined;
      await refreshMe();
      go(`/edit/${edit}`);
    } catch (e: any) {
      if (e.code !== "offline") request.current = undefined;
      setProblem(e.message);
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm("Delete this video, its reels and its preview links? This cannot be undone.")) return;
    try { await api("DELETE", `/api/projects/${id}`); go("/"); } catch (e: any) { setProblem(e.message); }
  };
  const move = async (teamId: string) => {
    const to = teams?.find((x) => x.id === teamId);
    if (!to || !confirm(`Move this video and its reels to ${to.name}? Everyone in the team will be able to edit them. It cannot be moved back.`)) return;
    try { await api("POST", `/api/projects/${id}/team`, { teamId }); await reload(); } catch (e: any) { setProblem(e.message); }
  };
  const short = t && me.credits < t.credits;
  return (
    <main className="page">
      <div className="row spread">
        <div><h1 style={{ overflowWrap: "anywhere" }}>{p.title}</h1>{p.status === "ready" && <p className="soft">{length(p.duration)}, {p.hasAudio ? "with sound" : "no sound"}</p>}{p.team && <p className="soft" style={{ overflowWrap: "anywhere" }}>In {p.team.name}, added by {p.addedBy}</p>}</div>
        <div className="row">
          {!p.team && !!teams?.length && <select className="btn" aria-label="Move to a team" value="" onChange={(e) => void move(e.target.value)}><option value="">Move to a team</option>{teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          {p.canDelete && <button className="btn plain danger" onClick={remove}>Delete video</button>}
        </div>
      </div>
      {p.status === "preparing" && <div className="card stack" role="status"><h2>Preparing your video</h2><p className="soft">This usually takes less time than the video lasts. You can leave this page and come back.</p></div>}
      {p.status === "failed" && <div className="stack"><p className="note bad" role="alert">{p.failure}</p><p>Nothing was charged. <a href="/">Upload another video</a></p></div>}
      {p.edits.length > 0 && (
        <section className="stack">
          <h2>Reels from this video</h2>
          {p.edits.map((e) => (
            <div key={e.id} className="card row spread">
              <div><strong>{templates?.find((x) => x.id === e.templateId)?.name}</strong>
                <div className="soft small">{e.status === "processing" ? "Being edited" : e.status === "failed" ? e.failure : `Made ${new Date(e.createdAt).toLocaleString()}${p.team && e.madeBy ? ` by ${e.madeBy}` : ""}`}</div></div>
              {e.status !== "failed" && <button className="btn" onClick={() => go(`/edit/${e.id}`)}>{e.status === "ready" ? "Open" : "View progress"}</button>}
            </div>
          ))}
        </section>
      )}
      {p.status === "ready" && (<>
        <section className="stack">
          <h2>{p.edits.length ? "Make another reel" : "Pick a template"}</h2>
          <p className="soft">The template edits the whole video. You can change anything afterwards for free.</p>
          <div className="grid" role="radiogroup" aria-label="Templates">
            {templates?.map((x) => (
              <button key={x.id} className="tile" role="radio" aria-checked={picked === x.id} onClick={(e) => { void e.currentTarget.querySelector("video")?.play().catch(() => {}); setPicked(x.id); setProblem(""); request.current = undefined; }}
                onMouseEnter={(e) => void e.currentTarget.querySelector("video")?.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.querySelector("video")?.pause()}>
                <video className="frame" src={`/templates/${x.id}.mp4`} poster={`/templates/${x.id}.jpg`} muted loop playsInline preload="none" />
                <div><div className="row spread" style={{ flexWrap: "nowrap", alignItems: "baseline" }}><strong>{x.name}</strong><span className="price">{x.credits} credits</span></div><span className="soft small">{x.description}</span></div>
              </button>
            ))}
          </div>
        </section>
        {problem && <p className="note bad" role="alert">{problem}</p>}
        {t && (
          <div className="card row spread confirm" role="region" aria-label="Confirm credits">
            <div><strong>{t.name}: {t.credits} credits</strong><div className="soft small">{short ? `You have ${me.credits}. You need ${t.credits - me.credits} more. Your video stays here while you buy them.` : `You have ${me.credits}. After this you will have ${me.credits - t.credits}. ${p.team ? "This comes from your own credits. " : ""}Credits come back if the edit fails.`}</div></div>
            {short ? <button className="btn main" onClick={() => go("/credits")}>Buy credits</button> : <button className="btn main" disabled={busy} onClick={start}>{busy ? "Starting" : `Use ${t.credits} credits`}</button>}
          </div>
        )}
      </>)}
      {p.status !== "ready" && problem && <p className="note bad" role="alert">{problem}</p>}
    </main>
  );
};
