import "../src/fonts";
import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Reel } from "../src/Reel";
import { samples } from "../src/samples";
import { templates } from "../src/templates";

const q = new URLSearchParams(location.search);
const bare = q.has("bare"); // the parity test captures the video area alone

const App = () => {
  const ref = useRef<PlayerRef>(null);
  const [sample, setSample] = useState(q.get("sample") ?? "vertical-speech");
  const [templateId, setTemplate] = useState(q.get("template") ?? "explainer");
  const { file, ...rest } = samples[sample];
  useEffect(() => { Object.assign(window, { player: ref.current }); }, []);
  const player = (
    <Player ref={ref} component={Reel} inputProps={{ ...rest, src: `${file}.preview.mp4`, templateId }} durationInFrames={Math.round(rest.durationInSeconds * 30)}
      fps={30} compositionWidth={1080} compositionHeight={1920} controls={!bare} style={{ width: bare ? 540 : 360, height: bare ? 960 : 640 }} />
  );
  if (bare) return player;
  return (
    <main style={{ fontFamily: "Inter", padding: 24, display: "flex", gap: 32, flexWrap: "wrap" }}>
      {player}
      <section>
        <h1 style={{ fontSize: 24 }}>Pick a template</h1>
        {templates.map((t) => <p key={t.id}><button aria-pressed={t.id === templateId} onClick={() => setTemplate(t.id)} style={{ font: "700 16px Inter", padding: "12px 18px", border: `2px solid ${t.id === templateId ? t.colors.accent : "#ccc"}`, borderRadius: 10, background: "#fff" }}>{t.name}</button></p>)}
        <label>Sample <select value={sample} onChange={(e) => setSample(e.target.value)}>{Object.keys(samples).map((s) => <option key={s}>{s}</option>)}</select></label>
      </section>
    </main>
  );
};
createRoot(document.getElementById("root")!).render(<App />);
