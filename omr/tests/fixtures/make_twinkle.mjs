// Draws "Twinkle, Twinkle, Little Star" (public domain) with VexFlow and saves a PNG.
// Run: node omr/tests/fixtures/make_twinkle.mjs   (regenerates twinkle.png)
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const vexflow = readFileSync(path.resolve(here, "../../../node_modules/vexflow/build/cjs/vexflow.js"), "utf8");
// 6 phrases x 7 notes = 42 notes; each phrase = 2 bars (3 quarters + half on the second bar's end).
const phrases = [
  ["c/4", "c/4", "g/4", "g/4", "a/4", "a/4", "g/4"],
  ["f/4", "f/4", "e/4", "e/4", "d/4", "d/4", "c/4"],
  ["g/4", "g/4", "f/4", "f/4", "e/4", "e/4", "d/4"],
  ["g/4", "g/4", "f/4", "f/4", "e/4", "e/4", "d/4"],
  ["c/4", "c/4", "g/4", "g/4", "a/4", "a/4", "g/4"],
  ["f/4", "f/4", "e/4", "e/4", "d/4", "d/4", "c/4"],
];
const html = `<!doctype html><html><body style="margin:0;background:#fff"><div id="o"></div>
<script>${vexflow}</script><script>
window.done = VexFlow.loadFonts("Bravura", "Academico").then(() => { VexFlow.setFonts("Bravura", "Academico");
const { Renderer, Stave, StaveNote, Voice, Formatter } = VexFlow;
const phrases = ${JSON.stringify(phrases)};
const bars = [];
for (const p of phrases) { bars.push(p.slice(0, 4).map(k => [k, "q"])); bars.push([[p[4], "q"], [p[5], "q"], [p[6], "h"]]); }
const W = 1600, perLine = 4, barW = (W - 80) / perLine, lineH = 160;
const r = new Renderer(document.getElementById("o"), Renderer.Backends.SVG);
r.resize(W, 80 + lineH * Math.ceil(bars.length / perLine));
const ctx = r.getContext();
bars.forEach((b, i) => {
  const line = Math.floor(i / perLine), col = i % perLine;
  const first = col === 0;
  const extra = first ? 70 : 0;
  const x = 40 + col * barW;
  const st = new Stave(x, 40 + line * lineH, barW);
  if (first) st.addClef("treble");
  if (i === 0) st.addTimeSignature("4/4");
  st.setContext(ctx).draw();
  const notes = b.map(([k, d]) => new StaveNote({ keys: [k], duration: d }));
  const v = new Voice({ numBeats: 4, beatValue: 4 }).addTickables(notes);
  new Formatter().joinVoices([v]).format([v], barW - 30 - extra);
  v.draw(ctx, st);
});
});
</script></body></html>`;
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate(() => window.done);
await page.locator("#o svg").screenshot({ path: path.join(here, "twinkle.png") });
await browser.close();
