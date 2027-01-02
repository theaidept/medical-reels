import { bundle } from "@remotion/bundler";
import { makeCancelSignal, renderMedia, selectComposition } from "@remotion/renderer";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { EditSettings, Media, ReelProps, Word } from "../src/types";
import { config, root } from "./config";
import { failEdit, UserError } from "./credits";
import { one, pool, transaction, enqueue } from "./db";
import { sendNext, tellApp } from "./events";
import { file, mediaPath, prepareAsset, probe, transcode } from "./media";
import { assetIds, shareAssets } from "./teams";
import { applyDictionary, firstSettings, medicalTerms } from "./plan";

const run = promisify(execFile);
type Job = { id: number; kind: "prepare" | "edit" | "export" | "asset"; target: string; attempts: number };
const MAX_ATTEMPTS = 2;
let serveUrl: Promise<string> | undefined;
export const getBundle = () => (serveUrl ??= bundle({ entryPoint: path.join(root, "src/index.tsx"), publicDir: null }));

const transcribe = async (master: string, language: string, dictionary: string[]): Promise<Word[]> => {
  const wav = `${master}.wav`;
  try {
    await run("ffmpeg", ["-y", "-loglevel", "error", "-i", master, "-vn", "-ac", "1", "-ar", "16000", wav]);
    // The customer's own terms come first, because the model only reads a limited number of hints.
    const hints = [...dictionary, ...medicalTerms].join(", ").slice(0, 700);
    const { stdout } = await run(config.python, [path.join(root, "server/transcribe.py"), wav, config.whisperModel, language, hints], { timeout: 20 * 60_000, maxBuffer: 5e7 });
    return applyDictionary(JSON.parse(stdout), dictionary);
  } finally {
    await fs.rm(wav, { force: true });
  }
};

const local = (url: string) => `http://127.0.0.1:${config.port}${url}`;
/** Finds the files an edit uses: the owner's own, or in a team video, only files shared with that team. */
export const mediaFor = async (userId: string, s: EditSettings, teamId: string | null = null): Promise<Media> => {
  const ids = assetIds(s);
  if (!ids.length) return {};
  const { rows } = await pool.query("select id, kind, master_key, duration from assets a where status='ready' and id = any($1::uuid[]) and case when $3::uuid is null then user_id=$2 else exists (select 1 from asset_teams s where s.asset_id=a.id and s.team_id=$3) end", [ids, userId, teamId]);
  return Object.fromEntries(rows.map((a) => [a.id, { src: local(mediaPath(a.master_key)), kind: a.kind, duration: a.duration ?? undefined }]));
};

const handlers = {
  async prepare(id: string) {
    const p = await one(pool, "select * from projects where id = $1", [id]);
    if (!p || p.status === "ready") return;
    const info = await probe(file(p.upload_key));
    const [master, preview, thumb, clean] = ["master.mp4", "preview.mp4", "thumb.jpg", "clean.m4a"].map((n) => `${id}/${n}`);
    const out = await transcode(file(p.upload_key), info, file(master), file(preview), file(thumb), file(clean));
    await pool.query("update projects set status='ready', failure=null, master_key=$2, preview_key=$3, thumb_key=$4, width=$5, height=$6, duration=$7, has_audio=$8, clean_key=$9 where id=$1",
      [id, master, preview, thumb, out.width, out.height, out.duration, info.hasAudio, info.hasAudio ? clean : null]);
    await fs.rm(file(p.upload_key), { force: true });
  },
  async asset(id: string) {
    const a = await one(pool, "select status from assets where id=$1", [id]);
    if (a?.status !== "preparing") return;
    const out = await prepareAsset(file(`a/${id}/upload`), `a/${id}`);
    await pool.query("update assets set status='ready', kind=$2, master_key=$3, preview_key=$4, thumb_key=$5, duration=$6 where id=$1", [id, out.kind, out.master, out.preview, out.thumb, out.duration]);
    await fs.rm(file(`a/${id}/upload`), { force: true });
  },
  async edit(id: string) {
    const e = await one(pool, "select e.status, e.template_id, p.id as project_id, p.title, p.words, p.has_audio, p.master_key, p.language, u.dictionary, u.brand, e.user_id, p.team_id from edits e join projects p on p.id = e.project_id left join users u on u.id = e.user_id where e.id = $1", [id]);
    if (!e || e.status !== "processing") return;
    let words: Word[] | null = e.words;
    if (!words) {
      words = e.has_audio ? await transcribe(file(e.master_key), e.language, e.dictionary ?? []) : [];
      await pool.query("update projects set words = $2 where id = $1", [e.project_id, JSON.stringify(words)]);
    }
    const settings = firstSettings(e.template_id, e.title, words, [...(e.dictionary ?? []), ...medicalTerms], e.brand ?? {});
    await transaction(async (db) => {
      if (e.team_id && e.user_id) await shareAssets(db, e.team_id, e.user_id, assetIds(settings));
      const done = await db.query("update edits set status='ready', settings=$2, export_status='queued', export_version=version where id=$1 and status='processing'", [id, JSON.stringify(settings)]);
      if (!done.rowCount) return;
      await db.query("insert into edit_versions (edit_id, version, settings) values ($1, 1, $2) on conflict do nothing", [id, JSON.stringify(settings)]);
      await enqueue(db, "export", id); // the first download is made straight away
    });
  },
  async export(id: string) {
    const e = await one(pool, "select e.*, p.user_id as owner_id, p.team_id, p.master_key, p.clean_key, p.width, p.height, p.duration from edits e join projects p on p.id = e.project_id where e.id = $1", [id]);
    if (!e || e.status !== "ready" || (e.export_status === "ready" && e.export_version === e.version)) return;
    const version = e.version as number;
    await pool.query("update edits set export_status='rendering', export_version=$2, export_progress=0 where id=$1", [id, version]);
    const inputProps: ReelProps = { ...e.settings, templateId: e.template_id, src: local(mediaPath(e.master_key)), cleanSrc: e.clean_key ? local(mediaPath(e.clean_key)) : undefined, soundBase: local("/sounds/"), media: await mediaFor(e.owner_id, e.settings, e.team_id), sourceWidth: e.width, sourceHeight: e.height, durationInSeconds: e.duration };
    const url = await getBundle();
    const composition = await selectComposition({ serveUrl: url, id: "Reel", inputProps, browserExecutable: config.chrome, logLevel: "error" });
    const key = `${e.project_id}/${id}-v${version}.mp4`;
    let last = 0, outdated = false;
    const { cancelSignal, cancel } = makeCancelSignal();
    await renderMedia({
      cancelSignal, serveUrl: url, composition, inputProps, codec: "h264", x264Preset: "veryfast", concurrency: availableParallelism(), colorSpace: "bt709", outputLocation: file(key), overwrite: true, browserExecutable: config.chrome, logLevel: "error",
      onProgress: ({ progress }) => {
        if (progress - last < 0.05) return;
        last = progress;
        // No row means a newer version was asked for, or the video was deleted, so stop early.
        pool.query("update edits set export_progress=$2 where id=$1 and export_status='rendering' and export_version=$3", [id, progress, version])
          .then((r) => { if (!r.rowCount) { outdated = true; cancel(); } }, () => {});
      },
    }).catch((e) => { if (!outdated) throw e; });
    if (outdated) return void (await fs.rm(file(key), { force: true }));
    // Only publish the file if nobody asked for a newer version meanwhile.
    const old = await one(pool, "select export_key from edits where id=$1", [id]);
    const saved = await transaction(async (db) => {
      const r = await db.query("update edits set export_status='ready', export_key=$2, export_progress=1 where id=$1 and export_version=$3", [id, key, version]);
      if (r.rowCount) await tellApp(db, "reel.ready", id); // only the first finished file sends a message
      return r;
    });
    if (saved.rowCount && old?.export_key && old.export_key !== key) await fs.rm(file(old.export_key), { force: true });
  },
};

const giveUp = async (job: Job, error: unknown) => {
  const known = error instanceof UserError ? error.message : undefined;
  if (job.kind === "prepare") {
    const p = await one(pool, "update projects set status='failed', failure=$2 where id=$1 returning upload_key", [job.target, known ?? "Something went wrong while preparing this video. Please upload it again."]);
    if (p) await fs.rm(file(p.upload_key), { force: true });
  }
  if (job.kind === "asset") {
    await pool.query("update assets set status='failed', failure=$2 where id=$1", [job.target, known ?? "This file could not be prepared. Please try again."]);
    await fs.rm(file(`a/${job.target}`), { recursive: true, force: true });
  }
  if (job.kind === "edit") await failEdit(job.target, `${known ?? "Something went wrong with this edit."} Your credits have been returned.`);
  if (job.kind === "export") await pool.query("update edits set export_status='failed' where id=$1", [job.target]);
};

const claim = (kinds: Job["kind"][]) => one<Job>(pool,
  `update jobs set status='running', attempts=attempts+1, locked_until=now()+interval '2 minutes'
   where id = (select id from jobs where kind = any($1) and ((status='queued' and run_after<=now()) or (status='running' and locked_until<now()))
               order by id for update skip locked limit 1)
   returning id, kind, target, attempts`, [kinds]);

export const work = async (job: Job) => {
  const beat = setInterval(() => void pool.query("update jobs set locked_until=now()+interval '2 minutes' where id=$1", [job.id]).catch(() => {}), 30_000);
  try {
    if (job.attempts > MAX_ATTEMPTS) throw new Error("The worker stopped while running this job");
    await handlers[job.kind](job.target);
    await pool.query("update jobs set status='done' where id=$1", [job.id]);
  } catch (error) {
    console.error(`job ${job.id} ${job.kind} attempt ${job.attempts}:`, error);
    const final = error instanceof UserError || job.attempts >= MAX_ATTEMPTS;
    if (final) await giveUp(job, error);
    await pool.query("update jobs set status=$2, error=$3, run_after=now()+interval '5 seconds' where id=$1", [job.id, final ? "failed" : "queued", String(error).slice(0, 500)]);
  } finally {
    clearInterval(beat);
  }
};

export const startWorker = () => {
  let stopped = false;
  const loop = async (kinds: Job["kind"][]) => {
    while (!stopped) {
      const job = await claim(kinds).catch((e) => void console.error("claim failed", e));
      if (job) await work(job).catch((e) => console.error("job bookkeeping failed", e));
      else await new Promise((r) => setTimeout(r, 700));
    }
  };
  // One export at a time gets the whole machine. New uploads and edits never wait behind it.
  void loop(["prepare", "edit", "asset"]);
  void loop(["export"]);
  if (config.app?.eventsUrl) void (async () => {
    while (!stopped) if (!(await sendNext().catch((e) => void console.error("sending failed", e)))) await new Promise((r) => setTimeout(r, 2000));
  })();
  return () => { stopped = true; };
};
