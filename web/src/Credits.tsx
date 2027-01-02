import { useState } from "react";
import { api, useLoad } from "./api";

type Data = { credits: number; history: { amount: number; reason: string; createdAt: string; title?: string }[]; packs: { id: string; credits: number; cents: number }[]; canBuy: boolean; testCredits: boolean };
const label: Record<string, string> = { trial: "Welcome credits", purchase: "Credits bought", edit: "Reel", refund: "Returned after a failed edit", test: "Test credits" };

export const Credits = ({ refreshMe }: { refreshMe: () => void }) => {
  const { data, reload } = useLoad<Data>("/api/credits");
  const [error, setError] = useState("");
  const buy = async (packId: string) => { try { location.href = (await api("POST", "/api/credits/checkout", { packId })).url; } catch (e: any) { setError(e.message); } };
  if (!data) return <main className="page"><p className="soft">Loading</p></main>;
  return (
    <main className="page">
      <div><h1>{data.credits} credits</h1><p className="soft">Each template has one price, whatever the length of your video.{data.packs.length ? " Bought credits do not expire." : " On this test site they are free."}</p></div>
      {new URLSearchParams(location.search).has("paid") && <p className="note" role="status">Thank you. Your credits appear here as soon as the payment is confirmed. <button className="btn plain" onClick={() => { reload(); refreshMe(); }}>Refresh</button></p>}
      <section className="stack">
        <h2>{data.packs.length ? "Buy credits" : "Add credits"}</h2>
        {!data.canBuy && data.packs.length > 0 && <p className="note">Card payments are not set up yet.</p>}
        <div className="grid">{data.packs.map((p) => <div key={p.id} className="card stack"><strong style={{ fontSize: 22 }}>{p.credits} credits</strong><span className="soft">${(p.cents / 100).toFixed(2)}</span><button className="btn main" disabled={!data.canBuy} onClick={() => buy(p.id)}>Buy</button></div>)}</div>
        {data.testCredits && <div><button className="btn" onClick={() => api("POST", "/api/credits/test").then(() => { reload(); refreshMe(); })}>Add 50 test credits</button></div>}
        {error && <p className="note bad" role="alert">{error}</p>}
      </section>
      <section className="stack"><h2>History</h2>
        <table><thead><tr><th>What</th><th>When</th><th>Credits</th></tr></thead><tbody>{data.history.map((h, i) => <tr key={i}><td>{label[h.reason]}{h.title ? `: ${h.title}` : ""}</td><td className="soft">{new Date(h.createdAt).toLocaleDateString()}</td><td>{h.amount > 0 ? "+" : ""}{h.amount}</td></tr>)}</tbody></table>
      </section>
    </main>
  );
};
