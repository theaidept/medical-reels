import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptionStyle, EditSettings } from "../../src/types";

export class ApiError extends Error { constructor(public code: string, message: string) { super(message); } }
export const api = async <T = any>(method: string, url: string, body?: unknown): Promise<T> => {
  let r: Response;
  try { r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new ApiError("offline", "We could not reach the server. Check your connection and try again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.code ?? "server", data.message ?? "Something went wrong. Please try again.");
  return data;
};

/** Loads data, and keeps refreshing while `busy` says something is still in progress. */
export const useLoad = <T,>(url: string, busy?: (d: T) => boolean) => {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError>();
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const reload = useCallback(() => api<T>("GET", url).then((d) => { setData(d); setError(undefined); return d; }, (e) => { setError(e); return undefined; }), [url]);
  useEffect(() => {
    let timer: number, live = true;
    const tick = async () => {
      const d = await reload();
      if (live && (!d || busyRef.current?.(d))) timer = window.setTimeout(tick, d ? 1500 : 6000);
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [reload, data && busy?.(data)]);
  return { data, error, reload, setData };
};

export const go = (to: string) => { history.pushState(null, "", to); dispatchEvent(new PopStateEvent("popstate")); scrollTo(0, 0); };

export type Preset = { id: string; name: string; style: CaptionStyle };
export type Me = { presets: Preset[]; email: string; dictionary: string[]; credits: number; brand: { logoId?: string | null; textColor?: string | null; activeColor?: string | null } };
export type Team = { id: string; name: string; role: "owner" | "member"; inviteUntil?: string; videos: number; presets: Preset[]; members: { id: string; email: string; role: "owner" | "member" }[] };
export type Project = { team: { id: string; name: string } | null; id: string; title: string; status: "preparing" | "ready" | "failed"; failure?: string; createdAt: string; width: number; height: number; duration: number; hasAudio: boolean; thumb?: string; preview?: string; clean?: string };
export type Share = { url: string; enabled: boolean; allowDownload: boolean };
export type Edit = { id: string; templateId: string; credits: number; madeBy?: string; status: "processing" | "ready" | "failed"; failure?: string; settings: EditSettings; version: number; createdAt: string; export: { status: "none" | "queued" | "rendering" | "ready" | "failed"; progress: number; current: boolean }; share: Share | null };
export type TemplateCard = { id: string; name: string; description: string; credits: number; accent: string };
