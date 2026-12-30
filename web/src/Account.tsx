import { useState, type FormEvent } from "react";
import { api, type Me } from "./api";

export const Account = ({ me }: { me: Me }) => {
  const [error, setError] = useState("");
  const remove = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    try { await api("POST", "/api/account/delete", { password: new FormData(e.currentTarget).get("password") }); location.href = "/"; } catch (x: any) { setError(x.message); }
  };
  return (
    <main className="page" style={{ maxWidth: 680 }}>
      <div><h1>Your account</h1><p className="soft">{me.email}</p></div>
      <section className="card stack"><h2>Download your data</h2><p className="soft">Your transcripts, edits, saved styles and credit history in one file. Download finished videos from each reel.</p><div><a className="btn" href="/api/account/data">Download data</a></div></section>
      <form className="card stack" onSubmit={remove}><h2>Delete your account</h2>
        <p>This deletes your videos, reels, files and preview links, and any credits you have left{me.credits > 0 ? ` (${me.credits})` : ""}. It cannot be undone.</p>
        <label className="field">Your password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="note bad" role="alert">{error}</p>}
        <div><button className="btn danger">Delete account</button></div>
      </form>
    </main>
  );
};
