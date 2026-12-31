// Runs the built package (lib/) in Chrome. Every test gets a fresh page,
// because the recorder package is only loaded once per page.
// Set CHROME_PATH if Chrome isn't found.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
let browser, server;

before(async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("page.jsx", import.meta.url))],
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"development"' },
  });
  server = createServer((request, response) => {
    const isScript = request.url === "/page.js";
    response.setHeader("content-type", isScript ? "text/javascript" : "text/html");
    response.end(
      isScript
        ? outputFiles[0].text
        : '<!doctype html><meta charset="utf-8"><body><script src="/page.js"></script>'
    );
  });
  await new Promise((resolve) => server.listen(0, "localhost", resolve));
  const { CHROME_PATH } = process.env;
  browser = await chromium.launch(
    CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: "chrome" }
  );
});

after(async () => {
  await browser?.close();
  server?.close();
});

const stopped = { status: "stopped", onStop: 1, track: "ended" };
const cases = [
  [["startRecording", "stopRecording"], stopped],
  [["startRecording", "pauseRecording"], { status: "paused", onStop: 0, track: "live" }],
  [
    ["startRecording", "pauseRecording", "resumeRecording"],
    { status: "recording", onStop: 0, track: "live" },
  ],
  [["startRecording", "pauseRecording", "stopRecording"], stopped],
  [["startRecording", "startRecording", "stopRecording"], stopped],
];

for (const [calls, expected] of cases) {
  test(`first mount: ${calls.join(", ")}`, async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://localhost:${server.address().port}`);
    const result = await page.evaluate((calls) => runOnMount(calls), calls);
    await page.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(result, { nativeStarts: 1, ...expected });
  });
}

test("renders on a server, without a DOM", () => {
  const { createElement } = require("react");
  const { renderToString } = require("react-dom/server");
  const { ReactMediaRecorder } = require("../lib");
  const html = renderToString(
    createElement(ReactMediaRecorder, { render: ({ status }) => status })
  );
  assert.equal(html, "idle");
});
