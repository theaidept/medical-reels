// Makes the 720p copy that the browser preview plays.
// - Browsers round seek times, so a seek to the exact start of a frame can show the frame before it.
//   Moving every timestamp 2 ticks (0.13 ms) earlier fixes that; the first frame stays at zero.
// - The BT.709 tags keep colours the same as in the export.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { root } from "./lib.mjs";

for (const name of ["vertical-silent", "vertical-speech", "wide-silent", "wide-speech"]) {
  const file = path.join(root, "samples", name);
  const ff = (...a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a]);
  ff("-i", `${file}.mp4`, "-vf", `scale=${name.startsWith("wide") ? "1280:720" : "720:1280"}`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15", "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-video_track_timescale", "15360", `${file}.tmp.mp4`);
  // Shift in a second pass: while encoding, a tick is a whole frame, not 1/15360 s.
  ff("-i", `${file}.tmp.mp4`, "-c", "copy", "-video_track_timescale", "15360", "-bsf:v", "setts=pts='if(gt(PTS,0),PTS-2,PTS)':dts=DTS-2",
    "-movflags", "+faststart", `${file}.preview.mp4`);
  fs.rmSync(`${file}.tmp.mp4`);
}
