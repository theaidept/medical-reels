import { useEffect } from "react";
import { useLoad } from "./api";

export const Preview = ({ token }: { token: string }) => {
  const { data, error } = useLoad<{ title: string; video: string | null; updating: boolean; allowDownload: boolean }>(`/api/share/${token}`, (d) => d.updating);
  useEffect(() => { if (data) document.title = data.title; }, [data?.title]);
  if (error?.code === "link_off") return <main className="public"><h1>This preview is not available</h1><p className="soft">The owner may have turned the link off. Ask them for a new one.</p></main>;
  if (!data) return <main className="public"><p className="soft" role="status">{error?.message ?? "Loading"}</p></main>;
  return (
    <main className="public">
      <h1 style={{ fontSize: 22 }}>{data.title}</h1>
      {data.video ? <video key={data.video} src={data.video} controls playsInline preload="metadata" controlsList={data.allowDownload ? undefined : "nodownload"} /> : <p className="soft" role="status">This reel is still being made. It will appear here when it is ready.</p>}
      {data.updating && data.video && <p className="soft small" role="status">A newer version is on its way.</p>}
      {data.allowDownload && data.video && <a className="btn" href={`/api/share/${token}/video?download`}>Download</a>}
      <p className="soft small">Made with Medical Reels</p>
    </main>
  );
};
