import "@fontsource/inter/400.css";
import "../../src/fonts";
import "./style.css";
import { lazy, StrictMode, Suspense, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { api, go, useLoad, type Me } from "./api";
import { Account } from "./Account";
import { Brand } from "./Brand";
import { Credits } from "./Credits";
import { Dashboard } from "./Dashboard";
import { Preview } from "./Preview";
import { ProjectPage } from "./ProjectPage";
const Editor = lazy(() => import("./Editor").then((m) => ({ default: m.Editor })));

const SignIn = ({ done }: { done: () => void }) => {
  const [isNew, setNew] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try { await api("POST", isNew ? "/api/signup" : "/api/login", { email: f.get("email"), password: f.get("password") }); done(); }
    catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <main className="page narrow">
      <div className="stack">
        <h1>Medical Reels</h1>
        <p className="soft">Upload a video, pick a template, and get a finished reel to share or download.</p>
      </div>
      <form className="card stack" onSubmit={submit}>
        <h2>{isNew ? "Create your account" : "Sign in"}</h2>
        <label className="field">Email<input name="email" type="email" autoComplete="email" required /></label>
        <label className="field">Password<input name="password" type="password" autoComplete={isNew ? "new-password" : "current-password"} minLength={isNew ? 10 : undefined} required />{isNew && <span className="hint">At least 10 characters</span>}</label>
        {error && <p className="note bad" role="alert">{error}</p>}
        <button className="btn main" disabled={busy}>{isNew ? "Create account" : "Sign in"}</button>
        <button type="button" className="btn plain" onClick={() => { setNew(!isNew); setError(""); }}>{isNew ? "I already have an account" : "Create a new account"}</button>
      </form>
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
  if (error?.code === "signed_out") return <SignIn done={reload} />;
  if (!me) return <main className="page"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;
  const link = (to: string) => (e: React.MouseEvent) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } };
  return (
    <>
      <header className="top">
        <a className="logo" href="/" onClick={link("/")}>Medical Reels</a>
        <a className="btn plain" href="/brand" onClick={link("/brand")}>Brand</a>
        <a className="btn" href="/credits" onClick={link("/credits")}>{me.credits} credits</a>
        <a className="btn plain" href="/account" onClick={link("/account")}>Account</a>
        <button className="btn plain" onClick={() => api("POST", "/api/logout").then(() => { go("/"); reload(); })}>Sign out</button>
      </header>
      <Suspense fallback={<main className="page"><p className="soft">Loading the editor</p></main>}>
        {page === "video" ? <ProjectPage key={id} id={id} me={me} refreshMe={reload} />
          : page === "edit" ? <Editor key={id} id={id} me={me} refreshMe={reload} />
          : page === "credits" ? <Credits refreshMe={reload} />
          : page === "account" ? <Account me={me} />
          : page === "brand" ? <Brand me={me} refreshMe={reload} />
          : <Dashboard me={me} refreshMe={reload} />}
      </Suspense>
    </>
  );
};
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
