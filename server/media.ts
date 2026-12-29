import { execFile } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config";
import { UserError } from "./credits";

const run = promisify(execFile);
export const file = (key: string) => path.join(config.dataDir, key);

// Media links are signed and expire, so knowing a file name is not enough to open it.
const sign = (key: string, exp: number) => createHmac("sha256", config.mediaSecret).update(`${key}:${exp}`).digest("base64url");
export const mediaUrl = (key: string, hours = 6) => {
  // Rounded to the hour so the address stays the same between refreshes and the player does not reload.
  const exp = (Math.floor(Date.now() / 3_600_000) + 1 + hours) * 3600;
  return `/media/${key}?exp=${exp}&sig=${sign(key, exp)}`;
};
export const validMedia = (key: string, exp: string, sig: string) => {
  const want = Buffer.from(sign(key, Number(exp))), got = Buffer.from(sig ?? "");
  return Number(exp) * 1000 > Date.now() && want.length === got.length && timingSafeEqual(want, got);
};

export type Probe = { width: number; height: number; duration: number; hasAudio: boolean; hdr: boolean };
const FORMATS = /mp4|mov|matroska|webm|avi|mpeg|asf|flv|3gp/;
// Only local files: a crafted playlist must not make the server fetch other addresses.
const SAFE = ["-protocol_whitelist", "file"];

export const probe = async (input: string): Promise<Probe> => {
  const bad = new UserError(422, "bad_format", "We could not read this file as a video. Please upload an MP4 or MOV.");
  let info: any;
  try {
    info = JSON.parse((await run("ffprobe", ["-v", "error", ...SAFE, "-show_format", "-show_streams", "-of", "json", input], { timeout: 60_000, maxBuffer: 1e7 })).stdout);
  } catch { throw bad; }
  const v = info.streams?.find((s: any) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const duration = Number(info.format?.duration ?? v?.duration);
  if (!v || !FORMATS.test(info.format.format_name) || !(duration > 0)) throw bad;
  if (duration > config.maxSeconds + 0.5) throw new UserError(422, "too_long", `This video is ${Math.ceil(duration / 60)} minutes long. The limit is ${config.maxSeconds / 60} minutes.`);
  if (duration < 1) throw new UserError(422, "too_short", "This video is shorter than 1 second.");
  const turned = Math.abs(v.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  return {
    width: turned ? v.height : v.width, height: turned ? v.width : v.height, duration,
    hasAudio: info.streams.some((s: any) => s.codec_type === "audio"),
    hdr: ["smpte2084", "arib-std-b67"].includes(v.color_transfer),
  };
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
export const fit = (w: number, h: number, short: number) => {
  const k = Math.min(1, short / Math.min(w, h));
  return { width: even(w * k), height: even(h * k) };
};
const TAGS = ["-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-video_track_timescale", "15360"];
const ff = (args: string[]) => run("ffmpeg", ["-y", "-loglevel", "error", ...args], { timeout: 20 * 60_000, maxBuffer: 1e7 });

/** A steady 30 fps 1080p copy for exports, and a light 720p copy for the browser preview. */
export const transcode = async (input: string, p: Probe, master: string, preview: string, thumb: string) => {
  const m = fit(p.width, p.height, 1080), s = fit(p.width, p.height, 720);
  const colour = p.hdr
    ? "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
    : "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";
  await ff([...SAFE, "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-t", String(config.maxSeconds), "-vf", `${colour},scale=${m.width}:${m.height},setsar=1,fps=30`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", ...TAGS, "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k", "-movflags", "+faststart", master]);
  const tmp = `${preview}.tmp.mp4`;
  await ff(["-i", master, "-vf", `scale=${s.width}:${s.height}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", "15", ...TAGS, "-c:a", "copy", tmp]);
  // Browsers round seek times. Moving frames 0.13 ms earlier stops a paused preview showing the frame before.
  await ff(["-i", tmp, "-c", "copy", "-video_track_timescale", "15360", "-bsf:v", "setts=pts='if(gt(PTS,0),PTS-2,PTS)':dts=DTS-2", "-movflags", "+faststart", preview]);
  await ff(["-ss", String(Math.min(1, p.duration / 2)), "-i", preview, "-frames:v", "1", "-vf", "scale=360:-2", thumb]);
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=duration", "-of", "csv=p=0", master]);
  return { ...m, duration: Number(stdout) };
};
