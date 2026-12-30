import { useRef, useState } from "react";
import { api, useLoad } from "./api";

export type Asset = { mine: boolean; id: string; name: string; status: "preparing" | "ready" | "failed"; failure?: string; kind: "image" | "video" | "audio"; duration?: number; src?: string; thumb?: string };
export const useAssets = (team?: string) => useLoad<Asset[]>(team ? `/api/assets?team=${team}` : "/api/assets", (d) => d.some((a) => a.status === "preparing"));

const ACCEPT = { visual: "image/*,video/*", audio: "audio/*", image: "image/*" };
/** Uploads one of the customer's own files, after they confirm they may use it. */
export const AddFile = ({ type, label, added }: { type: keyof typeof ACCEPT; label: string; added: (id: string) => void }) => {
  const input = useRef<HTMLInputElement>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (f?: File) => {
    if (!f) return;
    if (f.size > 200 * 1024 * 1024) return setError("This file is larger than 200 MB.");
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("permission", "yes");
    form.set("file", f);
    try {
      const r = await fetch("/api/assets", { method: "POST", body: form });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message);
      added(d.id);
    } catch (e: any) { setError(e.message || "The upload did not work. Please try again."); }
    setBusy(false);
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <label className="check small"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have the right to use the files I add.</label>
      <div><button className="btn" disabled={!ok || busy} onClick={() => input.current?.click()}>{busy ? "Uploading" : label}</button></div>
      <input ref={input} type="file" hidden accept={ACCEPT[type]} data-testid={`add-${type}`} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ""; }} />
      {error && <p className="note bad small" role="alert">{error}</p>}
    </div>
  );
};

export const FileRow = ({ a, children, reload }: { a: Asset; children?: React.ReactNode; reload: () => void }) => {
  const remove = async () => { if (confirm(`Delete ${a.name}? It will also disappear from reels that use it.`)) { await api("DELETE", `/api/assets/${a.id}`).catch(() => {}); reload(); } };
  return (
    <div className="file">
      {a.thumb ? <img src={a.thumb} alt="" /> : <span className="blank" />}
      <div style={{ minWidth: 0, flex: 1 }}><div className="cutoff">{a.name}</div>{a.status !== "ready" && <div className={`small ${a.status === "failed" ? "bad-text" : "soft"}`}>{a.status === "failed" ? a.failure : "Preparing"}</div>}{!a.mine && <div className="small soft">Shared by your team</div>}</div>
      {a.status === "ready" && children}
      {a.mine && <button className="btn plain danger" onClick={remove} aria-label={`Delete ${a.name}`}>Delete</button>}
    </div>
  );
};
