import "@fontsource/inter/400.css";
import "../../src/fonts";
import "./style.css";
import { lazy, StrictMode, Suspense, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { api, go, useLoad, type Me, type TemplateCard } from "./api";
import { Account } from "./Account";
import { Brand } from "./Brand";
import { Credits } from "./Credits";
import { Dashboard } from "./Dashboard";
import { Preview } from "./Preview";
import { Join, Teams } from "./Teams";
import { ProjectPage } from "./ProjectPage";
const Editor = lazy(() => import("./Editor").then((m) => ({ default: m.Editor })));

const SignIn = ({ done }: { done: () => void }) => {
  const teamOnly = !!useLoad<{ teamOnly: boolean }>("/api/site").data?.teamOnly;
  const [isNew, setNew] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try { await api("POST", isNew ? "/api/signup" : "/api/login", { email: f.get("email"), password: f.get("password"), ...(isNew && teamOnly && { code: f.get("code") }) }); done(); }
    catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{isNew ? "Create your account" : "Sign in"}</h2>
      <label className="field">Email<input name="email" type="email" autoComplete="email" required /></label>
      <label className="field">Password<input name="password" type="password" autoComplete={isNew ? "new-password" : "current-password"} minLength={isNew ? 10 : undefined} required />{isNew && <span className="hint">At least 10 characters</span>}</label>
      {isNew && teamOnly && <label className="field">Team code<input name="code" autoComplete="off" autoCapitalize="off" spellCheck={false} required /><span className="hint">This test site is only for the team</span></label>}
      {error && <p className="note bad" role="alert">{error}</p>}
      <button className="btn main" disabled={busy}>{isNew ? "Create account" : "Sign in"}</button>
      <button type="button" className="btn plain" onClick={() => { setNew(!isNew); setError(""); }}>{isNew ? "I already have an account" : "Create a new account"}</button>
    </form>
  );
};

const Landing = ({ done, invited }: { done: () => void; invited: boolean }) => {
  const { data: templates } = useLoad<TemplateCard[]>("/api/templates");
  const trial = templates && Math.min(...templates.map((t) => t.credits));
  return (
    <main className="page landing">
      <strong className="logo">Medical Reels</strong>
      {invited && <p className="note">You have been invited to a team. Create an account or sign in to join it.</p>}
      <section className="hero">
        <div className="stack" style={{ gap: 18 }}>
          <h1>Turn medical footage into finished reels</h1>
          <p className="lead">Upload a video of up to 5 minutes and pick a template. Medical Reels adds the captions, trims the silences and edits the whole thing.</p>
          <p className="soft">{trial ? `New accounts start with ${trial} credits, enough for one reel. ` : ""}No card needed.</p>
        </div>
        <SignIn done={done} />
      </section>
      <section className="stack">
        <h2>Five templates, each with one flat price</h2>
        <div className="grid">{templates?.map((t) => (
          <div key={t.id} className="tile" style={{ cursor: "default" }} onMouseEnter={(e) => void e.currentTarget.querySelector("video")?.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.querySelector("video")?.pause()}>
            <video className="frame" src={`/templates/${t.id}.mp4`} poster={`/templates/${t.id}.jpg`} muted loop playsInline preload="none" aria-label={`Sample of the ${t.name} template`} />
            <div><div className="row spread" style={{ flexWrap: "nowrap", alignItems: "baseline" }}><strong>{t.name}</strong><span className="price">{t.credits} credits</span></div><span className="soft small">{t.description}</span></div>
          </div>))}</div>
      </section>
      <section className="facts">
        <div><h2>You see the cost first</h2><p className="soft">Credits are taken when you confirm a template, whatever the length of your video. If the edit fails, they come back.</p></div>
        <div><h2>Changes are free</h2><p className="soft">Fix a word, cut a sentence, add your own images or music, then download again as often as you like.</p></div>
        <div><h2>Share before you post</h2><p className="soft">Send a preview link that opens without an account. Turn it off whenever you want.</p></div>
      </section>
    </main>
  );
};

const App = () => {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => { const f = () => setPath(location.pathname); addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, []);
  const [, page, id] = path.split("/");
  if (page === "p") return <Preview token={id} />;
  return <Private page={page} id={id} />;
};
const Private = ({ page, id }: { page: string; id: string }) => {
  const { data: me, error, reload } = useLoad<Me>("/api/me");
  if (error?.code === "signed_out") return <Landing done={reload} invited={page === "join"} />;
  if (!me) return <main className="page"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;
  const link = (to: string) => (e: React.MouseEvent) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } };
  return (
    <>
      <header className="top">
        <a className="logo" href="/" onClick={link("/")}>Medical Reels</a>
        <a className="btn plain" href="/brand" onClick={link("/brand")}>Brand</a>
        <a className="btn plain" href="/teams" onClick={link("/teams")}>Teams</a>
        <a className="btn" href="/credits" onClick={link("/credits")}>{me.credits} credits</a>
        <a className="btn plain" href="/account" onClick={link("/account")}>Account</a>
        <button className="btn plain" onClick={() => api("POST", "/api/logout").then(() => { go("/"); reload(); })}>Sign out</button>
      </header>
      <Suspense fallback={<main className="page"><p className="soft">Loading the editor</p></main>}>
        {page === "video" ? <ProjectPage key={id} id={id} me={me} refreshMe={reload} />
          : page === "edit" ? <Editor key={id} id={id} me={me} refreshMe={reload} />
          : page === "credits" ? <Credits refreshMe={reload} />
          : page === "account" ? <Account me={me} />
          : page === "teams" ? <Teams me={me} />
          : page === "join" ? <Join token={id} />
          : page === "brand" ? <Brand me={me} refreshMe={reload} />
          : <Dashboard me={me} refreshMe={reload} />}
      </Suspense>
    </>
  );
};
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
