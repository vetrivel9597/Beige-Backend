const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { test } = require("node:test");
const { promisify } = require("node:util");
const ffmpeg = require("ffmpeg-static");
const { getVisionImages } = require("../utils/aiMedia");

const run = promisify(execFile);

test("AI video sampling accepts clips shorter than the sample interval", async () => {
  const { stdout: buffer } = await run(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=160x160:r=24",
    "-t", "0.8", "-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov",
    "-f", "mp4", "pipe:1",
  ], { encoding: "buffer" });

  const images = await getVisionImages({ buffer, mimetype: "video/mp4", originalname: "short.mp4" });
  assert.equal(images.length, 1);
  assert.equal(images[0].mimeType, "image/jpeg");
  assert.ok(images[0].buffer.length > 0);
});
