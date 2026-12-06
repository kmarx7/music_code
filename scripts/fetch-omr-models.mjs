#!/usr/bin/env node
/**
 * fetch-omr-models.mjs — Vercel build step for photo score recognition (Phase 8 step 5).
 *
 * homr 0.7.1 downloads its models at first run into its own package folder. On Vercel the function's /tmp
 * (500 MB) is already used by the Python packages, so the models are fetched here, at build time, into
 * omr/models/<segmentation|transformer>/ and shipped read-only with api/omr.py (vercel.json includeFiles).
 * omr/service.py links them into homr's folder. These are the CPU (fp32) models homr 0.7.1 asks for on Linux.
 * Skips files already present. Run: node scripts/fetch-omr-models.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = "https://github.com/liebharc/homr/releases/download/onnx_checkpoints/";
const MODELS = [
  ["segmentation", "segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f"],
  ["transformer", "encoder_pytorch_model_509-2293bba14bfea47d9d28411339362af15fce4c31"],
  ["transformer", "decoder_pytorch_model_509-2293bba14bfea47d9d28411339362af15fce4c31"],
];
const ROOT = join(process.cwd(), "omr", "models");

function unzip(zip, dir) {
  try {
    execFileSync("unzip", ["-o", "-q", zip, "-d", dir]);
  } catch {
    execFileSync("python3", ["-m", "zipfile", "-e", zip, dir]);
  }
}

for (const [folder, name] of MODELS) {
  const dir = join(ROOT, folder);
  const target = join(dir, `${name}.onnx`);
  if (existsSync(target)) { console.log(`omr model present: ${folder}/${name}.onnx`); continue; }
  mkdirSync(dir, { recursive: true });
  const response = await fetch(`${BASE}${name}.zip`);
  if (!response.ok) throw new Error(`omr model download failed: ${name} (${response.status})`);
  const zip = join(dir, `${name}.zip`);
  writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  try { unzip(zip, dir); } finally { rmSync(zip, { force: true }); }
  if (!existsSync(target)) throw new Error(`omr model missing after unzip: ${folder}/${name}.onnx`);
  console.log(`omr model fetched: ${folder}/${name}.onnx`);
}
