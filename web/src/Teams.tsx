import { useState, type FormEvent } from "react";
import { api, go, useLoad, type Me, type Team } from "./api";

export const Teams = ({ me }: { me: Me }) => {
  const { data: teams, error, reload } = useLoad<Team[]>("/api/teams");
  const [problem, setProblem] = useState("");
  const [link, setLink] = useState<{ team: string; url: string; days: number }>();
  const act = async (f: () => Promise<unknown>) => { setProblem(""); try { await f(); await reload(); } catch (e: any) { setProblem(e.message); } };
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    void act(async () => { await api("POST", "/api/teams", { name: new FormData(form).get("name") }); form.reset(); });
  };
  const myId = (t: Team) => t.members.find((m) => m.email === me.email)!.id;
  return (
    <main className="page" style={{ maxWidth: 760 }}>
      <div><h1>Teams</h1><p className="soft">Everyone in a team can open its videos, edit its reels and use its files and styles. Each person pays for the reels they start, from their own credits.</p></div>
      {(problem || (error && !teams)) && <p className="note bad" role="alert">{problem || error?.message}</p>}
      {teams?.map((t) => (
        <section key={t.id} className="card stack" aria-label={t.name}>
          <div className="row spread"><h2 style={{ overflowWrap: "anywhere" }}>{t.name}</h2><span className="soft small">{t.videos} {t.videos === 1 ? "video" : "videos"}</span></div>
          {t.members.map((m) => (
            <div key={m.id} className="row spread">
              <span style={{ overflowWrap: "anywhere" }}>{m.email} {m.role === "owner" && <span className="soft small">Owner</span>}</span>
              {t.role === "owner" && m.role === "member" && <span className="row">
                <button className="btn plain" aria-label={`Make ${m.email} the owner`} onClick={() => confirm(`Make ${m.email} the owner of ${t.name}? You will become a member.`) && act(() => api("POST", `/api/teams/${t.id}/owner`, { userId: m.id }))}>Make owner</button>
                <button className="btn plain danger" aria-label={`Remove ${m.email}`} onClick={() => confirm(`Remove ${m.email} from ${t.name}? Videos they added stay with the team, and the invitation link is switched off.`) && act(() => api("DELETE", `/api/teams/${t.id}/members/${m.id}`))}>Remove</button>
              </span>}
            </div>
          ))}
          {link?.team === t.id && <div className="stack" style={{ gap: 8 }}>
            <label className="field">Invitation link<input readOnly value={link.url} onFocus={(e) => e.target.select()} /><span className="hint">Anyone with this link can join for {link.days} days. Copy it now, because it is only shown once.</span></label>
          </div>}
          {t.role === "owner" ? (
            <div className="row">
              <button className="btn" onClick={() => act(async () => setLink({ team: t.id, ...(await api<{ url: string; days: number }>("POST", `/api/teams/${t.id}/invite`)) }))}>{t.inviteUntil ? "Replace invitation link" : "Create invitation link"}</button>
              {t.inviteUntil && <button className="btn plain" onClick={() => act(async () => { await api("DELETE", `/api/teams/${t.id}/invite`); setLink(undefined); })}>Switch off link</button>}
              {t.videos === 0 && <button className="btn plain danger" onClick={() => confirm(`Delete the team ${t.name}?`) && act(() => api("DELETE", `/api/teams/${t.id}`))}>Delete team</button>}
            </div>
          ) : <div><button className="btn plain danger" onClick={() => confirm(`Leave ${t.name}? Videos you added stay with the team.`) && act(() => api("DELETE", `/api/teams/${t.id}/members/${myId(t)}`))}>Leave team</button></div>}
        </section>
      ))}
      <form className="card stack" onSubmit={create}><h2>Create a team</h2>
        <label className="field">Team name<input name="name" maxLength={60} required /></label>
        <div><button className="btn main">Create team</button></div>
      </form>
    </main>
  );
};

export const Join = ({ token }: { token: string }) => {
  const { data: t, error } = useLoad<{ teamId: string; name: string; owner: string; member: boolean }>(`/api/invites/${token}`);
  const [problem, setProblem] = useState("");
  const open = (id: string) => { chooseTeam(id); go("/"); };
  const accept = async () => { try { open((await api("POST", `/api/invites/${token}/accept`)).id); } catch (e: any) { setProblem(e.message); } };
  if (!t) return <main className="page narrow">{error ? <p className="note bad" role="alert">{error.message}</p> : <p className="soft" role="status">Loading</p>}</main>;
  return (
    <main className="page narrow"><div className="card stack">
      <h1 style={{ overflowWrap: "anywhere" }}>Join {t.name}</h1>
      <p>{t.owner} owns this team. Members can open and edit each other's team videos, and see each other's email address. Your personal videos stay private.</p>
      <p className="soft">You pay for the reels you start, from your own credits.</p>
      {problem && <p className="note bad" role="alert">{problem}</p>}
      <button className="btn main" onClick={t.member ? () => open(t.teamId) : accept}>{t.member ? "You are in this team. Open it" : "Join team"}</button>
    </div></main>
  );
};

/** The workspace last used on this device: a team's id, or nothing for personal. */
export const chosenTeam = () => { try { return localStorage.getItem("team") ?? ""; } catch { return ""; } };
export const chooseTeam = (id: string) => { try { localStorage.setItem("team", id); } catch { /* private browsing */ } };
