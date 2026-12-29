import { useState } from "react";
import { api, type Me } from "./api";
import { AddFile, FileRow, useAssets } from "./Assets";

export const Brand = ({ me, refreshMe }: { me: Me; refreshMe: () => Promise<unknown> }) => {
  const { data: assets, reload } = useAssets();
  const [brand, setBrand] = useState(me.brand);
  const [note, setNote] = useState("");
  const set = async (patch: Partial<Me["brand"]>) => {
    const next = { logoId: null, textColor: null, activeColor: null, ...brand, ...patch };
    setBrand(next);
    try { await api("PUT", "/api/brand", next); await refreshMe(); setNote("Saved"); } catch (e: any) { setNote(e.message); }
  };
  const colour = (key: "textColor" | "activeColor", label: string) => (
    <div className="row"><label className="field">{label}<input type="color" value={brand[key] ?? "#ffffff"} onChange={(e) => set({ [key]: e.target.value })} /></label>
      {brand[key] ? <button className="btn plain" onClick={() => set({ [key]: null })}>Use template colour</button> : <span className="soft small">Using the template colour</span>}</div>
  );
  const images = assets?.filter((a) => a.kind === "image" || a.status !== "ready") ?? [];
  return (
    <main className="page" style={{ maxWidth: 680 }}>
      <div><h1>Your brand</h1><p className="soft">New reels start with this logo and these caption colours. Reels you already made do not change.</p></div>
      <section className="card stack"><h2>Caption colours</h2>{colour("textColor", "Text")}{colour("activeColor", "Highlight")}</section>
      <section className="card stack"><h2>Logo</h2><p className="soft small">Shown in the top right corner. A PNG with a clear background works best.</p>
        {images.map((a) => <FileRow key={a.id} a={a} reload={reload}><button className="btn" aria-pressed={brand.logoId === a.id} onClick={() => set({ logoId: brand.logoId === a.id ? null : a.id })}>{brand.logoId === a.id ? "Stop using" : "Use as logo"}</button></FileRow>)}
        <AddFile type="image" label="Add a logo" added={() => void reload()} />
      </section>
      <p role="status" className="soft">{note}</p>
    </main>
  );
};
