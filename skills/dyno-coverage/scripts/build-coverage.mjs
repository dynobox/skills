#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

function usage(exitCode = 1) {
  console.error(
    "Usage: node build-coverage.mjs <manifest.json> [--out <output.html>]"
  );
  process.exit(exitCode);
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  usage(0);
}
if (args.length === 0) {
  usage(1);
}

let manifestArg = null;
let outArg = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--out" || a === "-o") {
    outArg = args[++i];
    if (!outArg) usage(1);
  } else if (a.startsWith("--out=")) {
    outArg = a.slice("--out=".length);
    if (!outArg) usage(1);
  } else if (!manifestArg && !a.startsWith("-")) {
    manifestArg = a;
  } else {
    console.error(`Unknown argument: ${a}`);
    usage(1);
  }
}

if (!manifestArg) usage(1);

const manifestPath = resolve(manifestArg);
const manifestDir = dirname(manifestPath);
const outPath = resolve(outArg ?? resolve(manifestDir, "index.html"));

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch (err) {
  console.error(`Failed to read manifest ${manifestPath}: ${err.message}`);
  process.exit(1);
}

if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
  console.error("Manifest error: root value must be a JSON object.");
  process.exit(1);
}

if (!Array.isArray(manifest.docs) || manifest.docs.length === 0) {
  console.error("Manifest error: 'docs' must be a non-empty array.");
  process.exit(1);
}

function splitDocumentLines(text) {
  const norm = text.replace(/\r\n?/g, "\n");
  const trimmed = norm.endsWith("\n") ? norm.slice(0, -1) : norm;
  return trimmed.split("\n");
}

function normalizeTree(rawManifest) {
  if (Array.isArray(rawManifest.tree)) {
    return rawManifest.tree;
  }
  if (rawManifest.version === 1 && Array.isArray(rawManifest.mappings)) {
    const fileMap = new Map();
    let fileIdx = 0;
    for (let i = 0; i < rawManifest.mappings.length; i++) {
      const m = rawManifest.mappings[i];
      if (typeof m !== "object" || m === null || Array.isArray(m)) {
        console.error(`Manifest error: mapping #${i} must be an object.`);
        process.exit(1);
      }
      if (!m.file || !m.scenarioId || !Array.isArray(m.refs)) {
        console.error(
          `Manifest error: mapping #${i} must have file, scenarioId, and refs.`
        );
        process.exit(1);
      }
      const hasAssertionId =
        typeof m.assertionId === "string" && m.assertionId.trim() !== "";
      const hasAssertionIndex =
        Number.isSafeInteger(m.assertionIndex) && m.assertionIndex >= 0;
      const keyLabel = hasAssertionId
        ? m.assertionId
        : hasAssertionIndex
          ? `assertion[${m.assertionIndex}]`
          : null;
      if (keyLabel === null) {
        console.error(
          `Manifest error: mapping #${i} must set assertionId or assertionIndex.`
        );
        process.exit(1);
      }
      let fileEntry = fileMap.get(m.file);
      if (!fileEntry) {
        fileEntry = {
          id: `file-${++fileIdx}`,
          file: m.file,
          title: m.file,
          scenariosMap: new Map(),
        };
        fileMap.set(m.file, fileEntry);
      }
      const scenKey = `${m.file}::${m.scenarioId}`;
      let scenEntry = fileEntry.scenariosMap.get(scenKey);
      if (!scenEntry) {
        scenEntry = {
          id: scenKey,
          name: m.scenarioId,
          prompt: "",
          assertions: [],
        };
        fileEntry.scenariosMap.set(scenKey, scenEntry);
      }
      scenEntry.assertions.push({
        id: `${scenKey}::${keyLabel}#${i}`,
        kind: "assert",
        code: keyLabel,
        note: m.note || "",
        refs: m.refs,
      });
    }
    return Array.from(fileMap.values()).map((f) => ({
      id: f.id,
      file: f.file,
      title: f.title,
      scenarios: Array.from(f.scenariosMap.values()),
    }));
  }
  console.error(
    "Manifest error: expected 'tree' array or coverage.json v1 ('version: 1' with 'mappings' array)."
  );
  process.exit(1);
}

const tree = normalizeTree(manifest);

const DOC_ID_RE = /^[A-Za-z0-9._-]+$/;
const docs = [];
const docLineCounts = new Map();

for (const d of manifest.docs) {
  if (
    typeof d !== "object" ||
    d === null ||
    typeof d.id !== "string" ||
    d.id.length === 0 ||
    typeof d.path !== "string" ||
    d.path.length === 0
  ) {
    console.error("Manifest error: each doc must have non-empty string 'id' and 'path'.");
    process.exit(1);
  }
  if (!DOC_ID_RE.test(d.id)) {
    console.error(`Manifest error: invalid doc id '${d.id}'.`);
    process.exit(1);
  }
  if (docLineCounts.has(d.id)) {
    console.error(`Manifest error: duplicate doc id '${d.id}'.`);
    process.exit(1);
  }
  const resolvedDocPath = isAbsolute(d.path) ? d.path : resolve(manifestDir, d.path);
  let rawContent;
  try {
    rawContent = readFileSync(resolvedDocPath, "utf8");
  } catch (err) {
    console.error(`Failed to read doc '${d.id}' at ${resolvedDocPath}: ${err.message}`);
    process.exit(1);
  }
  const content = rawContent.replace(/\r\n?/g, "\n");
  const lineCount = splitDocumentLines(content).length;
  docLineCounts.set(d.id, lineCount);
  docs.push({
    id: d.id,
    label: d.label || d.id,
    subtitle: d.subtitle || "",
    content,
  });
}

let totalScenarios = 0;
let totalAssertions = 0;
const coveredKeys = new Set();
const seenFileIds = new Set();
const seenScenarioIds = new Set();
const seenAssertionIds = new Set();

for (const f of tree) {
  if (
    typeof f !== "object" ||
    f === null ||
    typeof f.id !== "string" ||
    f.id.length === 0 ||
    typeof f.file !== "string" ||
    f.file.length === 0 ||
    !Array.isArray(f.scenarios)
  ) {
    console.error(`Manifest error: file entry must have string id, file, and scenarios.`);
    process.exit(1);
  }
  if (seenFileIds.has(f.id)) {
    console.error(`Manifest error: duplicate file id '${f.id}'.`);
    process.exit(1);
  }
  seenFileIds.add(f.id);
  for (const s of f.scenarios) {
    if (
      typeof s !== "object" ||
      s === null ||
      typeof s.id !== "string" ||
      s.id.length === 0 ||
      typeof s.name !== "string" ||
      s.name.length === 0 ||
      !Array.isArray(s.assertions)
    ) {
      console.error(`Manifest error: scenario in ${f.file} must have string id, name, and assertions.`);
      process.exit(1);
    }
    if (seenScenarioIds.has(s.id)) {
      console.error(`Manifest error: duplicate scenario id '${s.id}'.`);
      process.exit(1);
    }
    seenScenarioIds.add(s.id);
    totalScenarios++;
    for (const a of s.assertions) {
      if (
        typeof a !== "object" ||
        a === null ||
        typeof a.id !== "string" ||
        a.id.length === 0 ||
        typeof a.code !== "string" ||
        a.code.length === 0 ||
        !Array.isArray(a.refs)
      ) {
        console.error(`Manifest error: assertion in ${s.id} must have string id, code, and refs.`);
        process.exit(1);
      }
      if (a.id.includes(",")) {
        console.error(`Manifest error: assertion id '${a.id}' must not contain commas.`);
        process.exit(1);
      }
      if (seenAssertionIds.has(a.id)) {
        console.error(`Manifest error: duplicate assertion id '${a.id}'.`);
        process.exit(1);
      }
      seenAssertionIds.add(a.id);
      totalAssertions++;
      for (const r of a.refs) {
        if (typeof r !== "object" || r === null) {
          console.error(`Manifest error: ref in assertion '${a.id}' must be an object.`);
          process.exit(1);
        }
        const maxLine = docLineCounts.get(r.doc);
        if (!maxLine) {
          console.error(`Manifest error: assertion '${a.id}' references unknown doc '${r.doc}'.`);
          process.exit(1);
        }
        if (
          !Number.isSafeInteger(r.start) ||
          !Number.isSafeInteger(r.end) ||
          r.start < 1 ||
          r.end < r.start ||
          r.end > maxLine
        ) {
          console.error(
            `Manifest error: assertion '${a.id}' ref ${r.doc}:${r.start}-${r.end} out of bounds (1..${maxLine}).`
          );
          process.exit(1);
        }
        for (let ln = r.start; ln <= r.end; ln++) {
          coveredKeys.add(`${r.doc}:${ln}`);
        }
      }
    }
  }
}

const payload = {
  title: manifest.title || `${manifest.skillName || "Skill"} Coverage`,
  skillName: manifest.skillName || "skill",
  docs,
  tree,
};

const safeJson = JSON.stringify(payload)
  .replace(/</g, "\\u003c")
  .replace(/>/g, "\\u003e")
  .replace(/&/g, "\\u0026")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeAttr(payload.title)} · Dynobox</title>
<style>
  :root {
    --bg: #ffffff;
    --bg-subtle: #f8fafc;
    --bg-elev: #f1f5f9;
    --border: #e2e8f0;
    --border-strong: #cbd5e1;
    --text: #0f172a;
    --text-muted: #475569;
    --text-faint: #94a3b8;
    --code-bg: #f1f5f9;
    --code-block-bg: #0f172a;
    --code-block-text: #e2e8f0;
    --cov-bg: rgba(245, 158, 11, 0.16);
    --cov-border: #d97706;
    --cov-hover: rgba(245, 158, 11, 0.30);
    --active-bg: rgba(37, 99, 235, 0.18);
    --active-border: #2563eb;
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.10);
    --pass: #15803d;
    --pass-bg: #dcfce7;
    --fail: #b91c1c;
    --fail-bg: #fee2e2;
    --font-sans: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    --font-mono: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
  }

  [data-theme="dark"] {
    --bg: #0b0f17;
    --bg-subtle: #111827;
    --bg-elev: #1e293b;
    --border: #1f2937;
    --border-strong: #334155;
    --text: #e2e8f0;
    --text-muted: #94a3b8;
    --text-faint: #64748b;
    --code-bg: #1e293b;
    --code-block-bg: #070a10;
    --code-block-text: #e2e8f0;
    --cov-bg: rgba(245, 158, 11, 0.18);
    --cov-border: #f59e0b;
    --cov-hover: rgba(245, 158, 11, 0.34);
    --active-bg: rgba(59, 130, 246, 0.28);
    --active-border: #60a5fa;
    --accent: #60a5fa;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --pass: #4ade80;
    --pass-bg: rgba(34, 197, 94, 0.15);
    --fail: #f87171;
    --fail-bg: rgba(239, 68, 68, 0.18);
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.55;
    overflow: hidden;
  }

  .app {
    display: grid;
    grid-template-columns: 2fr 1fr;
    height: 100vh;
    width: 100vw;
  }

  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100vh;
    overflow: hidden;
  }

  .left-pane { border-right: 1px solid var(--border); }
  .right-pane { background: var(--bg-subtle); }

  .pane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .title-group {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .title-group h1 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }

  .stats-pill {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-elev);
    padding: 2px 8px;
    border-radius: 999px;
    white-space: nowrap;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .seg {
    display: inline-flex;
    background: var(--bg-elev);
    border-radius: 6px;
    padding: 2px;
    border: 1px solid var(--border);
  }

  .seg button, .btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    padding: 4px 9px;
    border-radius: 4px;
    cursor: pointer;
    transition: background 0.12s, color 0.12s;
  }

  .seg button.active {
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }

  .btn {
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .btn:hover { background: var(--bg-elev); color: var(--text); }

  .pane-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 20px 28px 64px;
    scroll-behavior: smooth;
  }

  .right-pane .pane-scroll { padding: 12px 14px 48px; }

  .doc-section {
    max-width: 860px;
    margin: 0 auto 32px;
  }

  .doc-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    margin-bottom: 14px;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 8px;
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-muted);
  }

  .doc-banner strong { color: var(--text); }

  .md-render h1 { font-size: 24px; margin: 22px 0 10px; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
  .md-render h2 { font-size: 18px; margin: 24px 0 8px; border-bottom: 1px solid var(--border); padding-bottom: 4px; }
  .md-render h3 { font-size: 15px; margin: 18px 0 6px; }
  .md-render p { margin: 8px 0; }
  .md-render ul { margin: 8px 0; padding-left: 22px; }
  .md-render li { margin: 4px 0; }
  .md-render code {
    font-family: var(--font-mono);
    font-size: 12.5px;
    background: var(--code-bg);
    padding: 1px 5px;
    border-radius: 4px;
  }
  .md-render a { color: var(--accent); text-decoration: none; }
  .md-render a:hover { text-decoration: underline; }

  .md-codeblock {
    background: var(--code-block-bg);
    color: var(--code-block-text);
    border-radius: 8px;
    padding: 10px 0;
    margin: 10px 0;
    overflow-x: auto;
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.55;
  }

  .md-codeblock .code-line {
    display: block;
    padding: 0 14px;
    white-space: pre;
  }

  .md-codeblock .code-line.covered {
    background: rgba(245, 158, 11, 0.22);
    border-left: 3px solid #f59e0b;
    padding-left: 11px;
    cursor: pointer;
  }

  .md-codeblock .code-line.covered:hover { background: rgba(245, 158, 11, 0.36); }

  .md-codeblock .code-line.active-hit {
    background: rgba(59, 130, 246, 0.38);
    border-left: 3px solid #60a5fa;
    padding-left: 11px;
  }

  .md-table-wrap { overflow-x: auto; margin: 12px 0; }
  .md-render table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .md-render th, .md-render td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; }
  .md-render th { background: var(--bg-elev); font-weight: 600; }

  .cov-span {
    background: var(--cov-bg);
    border-bottom: 2px solid var(--cov-border);
    border-radius: 3px;
    padding: 0 2px;
    cursor: pointer;
    transition: background 0.12s, box-shadow 0.12s;
  }
  .cov-span:hover, .cov-span.hover-preview { background: var(--cov-hover); }
  .cov-span.active-hit {
    background: var(--active-bg);
    border-bottom-color: var(--active-border);
    box-shadow: 0 0 0 2px var(--active-bg);
  }

  .cov-row { background: var(--cov-bg); cursor: pointer; }
  .cov-row:hover, .cov-row.hover-preview { background: var(--cov-hover); }
  .cov-row.active-hit { background: var(--active-bg); outline: 2px solid var(--active-border); }

  .raw-doc {
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.55;
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
    background: var(--bg);
  }

  .raw-line {
    display: grid;
    grid-template-columns: 48px 1fr auto;
    align-items: baseline;
    padding: 0 10px 0 0;
    border-left: 3px solid transparent;
  }
  .raw-line .ln {
    text-align: right;
    padding-right: 12px;
    color: var(--text-faint);
    user-select: none;
    font-size: 11px;
  }
  .raw-line .txt { white-space: pre-wrap; word-break: break-word; }
  .raw-line .badge {
    font-size: 10px;
    padding: 0 6px;
    border-radius: 999px;
    background: rgba(217, 119, 6, 0.18);
    color: var(--cov-border);
    margin-left: 8px;
    white-space: nowrap;
  }
  .raw-line.covered { background: var(--cov-bg); border-left-color: var(--cov-border); cursor: pointer; }
  .raw-line.covered:hover, .raw-line.hover-preview { background: var(--cov-hover); }
  .raw-line.active-hit { background: var(--active-bg); border-left-color: var(--active-border); }

  @keyframes pulseRing {
    0% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.55); }
    100% { box-shadow: 0 0 0 8px rgba(37, 99, 235, 0); }
  }
  .pulse { animation: pulseRing 0.65s ease-out; }

  .right-toolbar {
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }

  .search-row { display: flex; gap: 6px; }
  .search-input {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--text);
    font-family: inherit;
    font-size: 12.5px;
    outline: none;
  }
  .search-input:focus { border-color: var(--accent); }

  .filter-banner {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    font-size: 12px;
    color: var(--text);
  }
  .filter-banner.visible { display: flex; }

  .tree-file {
    margin-bottom: 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    overflow: hidden;
  }
  .tree-file-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    cursor: pointer;
    user-select: none;
    background: var(--bg);
    border-bottom: 1px solid transparent;
  }
  .tree-file.open > .tree-file-head { border-bottom-color: var(--border); }
  .tree-file-head:hover { background: var(--bg-elev); }
  .tree-file-head.selected { background: var(--accent-soft); }

  .chev {
    display: inline-block;
    width: 14px;
    text-align: center;
    font-size: 10px;
    color: var(--text-muted);
    transition: transform 0.12s;
    flex-shrink: 0;
  }
  .open > .tree-file-head .chev,
  .open > .tree-scen-head .chev { transform: rotate(90deg); }

  .file-name {
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
  }

  .count-pill {
    font-size: 10.5px;
    color: var(--text-muted);
    background: var(--bg-elev);
    padding: 1px 6px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .tree-file-body { display: none; padding: 6px; }
  .tree-file.open > .tree-file-body { display: block; }

  .tree-scen {
    margin-bottom: 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg-subtle);
  }
  .tree-scen:last-child { margin-bottom: 0; }
  .tree-scen-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    cursor: pointer;
    user-select: none;
  }
  .tree-scen-head:hover { background: var(--bg-elev); }
  .tree-scen-head.selected { background: var(--accent-soft); }
  .scen-name { font-size: 12.5px; font-weight: 600; flex: 1; min-width: 0; line-height: 1.3; }

  .status-dot {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 4px;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .status-dot.pass { background: var(--pass-bg); color: var(--pass); }
  .status-dot.fail { background: var(--fail-bg); color: var(--fail); }

  .tree-scen-body {
    display: none;
    padding: 4px 6px 6px 14px;
    border-top: 1px solid var(--border);
  }
  .tree-scen.open > .tree-scen-body { display: block; }

  .scen-prompt {
    font-size: 11.5px;
    color: var(--text-muted);
    margin: 2px 0 6px;
    padding: 5px 8px;
    border-left: 2px solid var(--border-strong);
    background: var(--bg);
    border-radius: 0 4px 4px 0;
  }

  .tree-assert {
    padding: 6px 8px;
    margin-bottom: 4px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s;
  }
  .tree-assert:last-child { margin-bottom: 0; }
  .tree-assert:hover, .tree-assert.hover-preview { border-color: var(--cov-border); background: var(--cov-bg); }
  .tree-assert.selected { border-color: var(--active-border); background: var(--active-bg); }

  .assert-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 3px; }
  .kind-pill {
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    text-transform: uppercase;
    background: var(--bg-elev);
    color: var(--text-muted);
  }
  .kind-skill    { background: #ede9fe; color: #5b21b6; }
  .kind-cmd      { background: #dbeafe; color: #1d4ed8; }
  .kind-not      { background: #fee2e2; color: #b91c1c; }
  .kind-seq      { background: #fef3c7; color: #b45309; }
  .kind-anyOf    { background: #e0f2fe; color: #0369a1; }
  .kind-tool     { background: #fce7f3; color: #be185d; }
  .kind-artifact { background: #ecfccb; color: #3f6212; }
  .kind-http     { background: #cffafe; color: #0e7490; }
  .kind-mcp      { background: #f3e8ff; color: #7e22ce; }
  .kind-verify   { background: #ffedd5; color: #c2410c; }
  .kind-msg      { background: #dcfce7; color: #15803d; }

  [data-theme="dark"] .kind-skill    { background: rgba(139,92,246,0.22); color: #c4b5fd; }
  [data-theme="dark"] .kind-cmd      { background: rgba(59,130,246,0.22); color: #93c5fd; }
  [data-theme="dark"] .kind-not      { background: rgba(239,68,68,0.22); color: #fca5a5; }
  [data-theme="dark"] .kind-seq      { background: rgba(245,158,11,0.22); color: #fcd34d; }
  [data-theme="dark"] .kind-anyOf    { background: rgba(14,165,233,0.22); color: #7dd3fc; }
  [data-theme="dark"] .kind-tool     { background: rgba(236,72,153,0.22); color: #f9a8d4; }
  [data-theme="dark"] .kind-artifact { background: rgba(132,204,22,0.22); color: #bef264; }
  [data-theme="dark"] .kind-http     { background: rgba(6,182,212,0.22); color: #67e8f9; }
  [data-theme="dark"] .kind-mcp      { background: rgba(168,85,247,0.22); color: #d8b4fe; }
  [data-theme="dark"] .kind-verify   { background: rgba(249,115,22,0.22); color: #fdba74; }
  [data-theme="dark"] .kind-msg      { background: rgba(34,197,94,0.22); color: #86efac; }

  .line-refs { font-family: var(--font-mono); font-size: 10.5px; color: var(--text-muted); }
  .assert-code { font-family: var(--font-mono); font-size: 11.5px; color: var(--text); word-break: break-word; line-height: 1.4; }
  .assert-note { font-size: 11.5px; color: var(--text-muted); margin-top: 3px; line-height: 1.35; }
  .empty-state { padding: 24px 12px; text-align: center; color: var(--text-muted); font-size: 12.5px; }
</style>
</head>
<body>
<div class="app">
  <section class="pane left-pane">
    <header class="pane-header">
      <div class="title-group">
        <h1 id="pageTitle"></h1>
        <span class="stats-pill" id="statsPill"></span>
      </div>
      <div class="controls">
        <div class="seg" role="group" aria-label="View mode">
          <button id="btnModeRendered" class="active" type="button">Markdown</button>
          <button id="btnModeRaw" type="button">Raw Lines</button>
        </div>
        <span id="docJumpBtns" class="controls"></span>
        <button class="btn" id="btnTheme" type="button" title="Toggle light/dark theme">Theme</button>
      </div>
    </header>
    <div class="pane-scroll" id="leftScroll"></div>
  </section>

  <aside class="pane right-pane">
    <header class="pane-header">
      <div class="title-group">
        <h1>Dynobox Test Tree</h1>
      </div>
      <div class="controls">
        <button class="btn" id="btnExpandAll" type="button">Expand</button>
        <button class="btn" id="btnCollapseAll" type="button">Collapse</button>
        <button class="btn" id="btnClearSel" type="button">Reset</button>
      </div>
    </header>
    <div class="right-toolbar">
      <div class="search-row">
        <input id="searchInput" class="search-input" type="search" placeholder="Search files, scenarios, assertions..." />
      </div>
      <div id="filterBanner" class="filter-banner">
        <span id="filterLabel"></span>
        <button id="btnClearFilter" class="btn" type="button">Clear</button>
      </div>
    </div>
    <div class="pane-scroll" id="rightScroll">
      <div id="treeContainer"></div>
    </div>
  </aside>
</div>

<script>
const DATA = ${safeJson};

const docById = new Map(DATA.docs.map(d => [d.id, d]));
const assertionById = new Map();
const scenarioById = new Map();
const fileById = new Map();
const lineToAssertions = new Map();

for (const f of DATA.tree) {
  fileById.set(f.id, f);
  for (const s of f.scenarios) {
    s.fileId = f.id;
    scenarioById.set(s.id, s);
    for (const a of s.assertions) {
      a.fileId = f.id;
      a.scenarioId = s.id;
      assertionById.set(a.id, a);
      for (const ref of a.refs) {
        for (let ln = ref.start; ln <= ref.end; ln++) {
          const key = ref.doc + ":" + ln;
          if (!lineToAssertions.has(key)) lineToAssertions.set(key, new Set());
          lineToAssertions.get(key).add(a.id);
        }
      }
    }
  }
}

const state = {
  mode: "rendered",
  selectedAssertionIds: new Set(),
  selectedNode: null,
  filterAssertionIds: null,
  filterSourceLabel: "",
  search: "",
  openFiles: new Set(DATA.tree.map(f => f.id)),
  openScenarios: new Set(),
};

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMd(text) {
  const tokens = [];
  let tmp = text.replace(/\`([^\`]+)\`/g, (_, code) => {
    const idx = tokens.length;
    tokens.push("<code>" + escapeHtml(code) + "</code>");
    return "\\u0000CODE" + idx + "\\u0000";
  });
  tmp = escapeHtml(tmp);
  tmp = tmp.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)]+)\\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  tmp = tmp.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
  tmp = tmp.replace(/\\u0000CODE(\\d+)\\u0000/g, (_, i) => tokens[Number(i)]);
  return tmp;
}

function lineAids(docId, ln) {
  const s = lineToAssertions.get(docId + ":" + ln);
  return s ? Array.from(s) : [];
}

function splitDocLines(rawText) {
  const norm = String(rawText).replace(/\\r\\n?/g, "\\n");
  return (norm.endsWith("\\n") ? norm.slice(0, -1) : norm).split("\\n");
}

function wrapLineInline(docId, ln, htmlContent) {
  const aids = lineAids(docId, ln);
  if (!aids.length) {
    return '<span data-doc="' + escapeHtml(docId) + '" data-line="' + ln + '">' + htmlContent + "</span>";
  }
  const label = docById.get(docId)?.label || docId;
  return '<span class="cov-span" data-doc="' + escapeHtml(docId) + '" data-line="' + ln + '" data-aids="' + escapeHtml(aids.join(",")) + '" title="' + escapeHtml(label) + " L" + ln + " · " + aids.length + " assertion" + (aids.length > 1 ? "s" : "") + '">' + htmlContent + "</span>";
}

function renderMarkdownWithLines(docId, rawText) {
  const lines = splitDocLines(rawText);
  const out = ['<div class="md-render">'];
  let i = 0;

  if (lines[0] === "---") {
    let endFm = 1;
    while (endFm < lines.length && lines[endFm] !== "---") endFm++;
    if (endFm < lines.length) {
      out.push('<div class="md-codeblock">');
      for (let k = 0; k <= endFm; k++) {
        const ln = k + 1;
        const aids = lineAids(docId, ln);
        const cls = aids.length ? "code-line covered" : "code-line";
        const attrs = aids.length ? ' data-aids="' + escapeHtml(aids.join(",")) + '" title="L' + ln + " · " + aids.length + ' assertion(s)"' : "";
        out.push('<span class="' + cls + '" data-doc="' + escapeHtml(docId) + '" data-line="' + ln + '"' + attrs + ">" + (escapeHtml(lines[k]) || " ") + "</span>");
      }
      out.push("</div>");
      i = endFm + 1;
    }
  }

  while (i < lines.length) {
    const line = lines[i];
    const ln = i + 1;

    if (!line.trim()) { i++; continue; }

    if (line.trim().startsWith("<!--") && line.trim().endsWith("-->")) {
      out.push('<p style="color:var(--text-faint);font-size:12px;font-family:var(--font-mono);">' + wrapLineInline(docId, ln, escapeHtml(line)) + "</p>");
      i++;
      continue;
    }

    if (line.trim().startsWith("\`\`\`")) {
      let j = i + 1;
      out.push('<div class="md-codeblock">');
      while (j < lines.length && !lines[j].trim().startsWith("\`\`\`")) {
        const cln = j + 1;
        const aids = lineAids(docId, cln);
        const cls = aids.length ? "code-line covered" : "code-line";
        const attrs = aids.length ? ' data-aids="' + escapeHtml(aids.join(",")) + '" title="L' + cln + " · " + aids.length + ' assertion(s)"' : "";
        out.push('<span class="' + cls + '" data-doc="' + escapeHtml(docId) + '" data-line="' + cln + '"' + attrs + ">" + (escapeHtml(lines[j]) || " ") + "</span>");
        j++;
      }
      out.push("</div>");
      i = j + 1;
      continue;
    }

    const hm = line.match(/^(#{1,3})\\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push("<h" + lvl + ">" + wrapLineInline(docId, ln, renderInlineMd(hm[2])) + "</h" + lvl + ">");
      i++;
      continue;
    }

    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\\|\\s*[-:]+/.test(lines[i + 1].trim())) {
      const headers = line.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map(c => c.trim());
      const haids = lineAids(docId, ln);
      const hcls = haids.length ? ' class="cov-row"' : "";
      const hattrs = haids.length ? ' data-aids="' + escapeHtml(haids.join(",")) + '" title="L' + ln + " · " + haids.length + ' assertion(s)"' : "";
      out.push('<div class="md-table-wrap"><table><thead><tr data-doc="' + escapeHtml(docId) + '" data-line="' + ln + '"' + hcls + hattrs + ">");
      for (const h of headers) out.push("<th>" + renderInlineMd(h) + "</th>");
      out.push("</tr></thead><tbody>");
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const rln = i + 1;
        const cells = lines[i].trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map(c => c.trim());
        const aids = lineAids(docId, rln);
        const cls = aids.length ? ' class="cov-row"' : "";
        const attrs = aids.length ? ' data-aids="' + escapeHtml(aids.join(",")) + '" title="L' + rln + " · " + aids.length + ' assertion(s)"' : "";
        out.push('<tr data-doc="' + escapeHtml(docId) + '" data-line="' + rln + '"' + cls + attrs + ">");
        for (const c of cells) out.push("<td>" + renderInlineMd(c) + "</td>");
        out.push("</tr>");
        i++;
      }
      out.push("</tbody></table></div>");
      continue;
    }

    if (/^\\s*-\\s+/.test(line)) {
      out.push("<ul>");
      while (i < lines.length && /^\\s*-\\s+/.test(lines[i])) {
        const itemLines = [];
        itemLines.push({ ln: i + 1, text: lines[i].replace(/^\\s*-\\s+/, "") });
        i++;
        while (i < lines.length && /^\\s{2,}\\S/.test(lines[i]) && !/^\\s*-\\s+/.test(lines[i])) {
          itemLines.push({ ln: i + 1, text: lines[i].trim() });
          i++;
        }
        out.push("<li>" + itemLines.map(x => wrapLineInline(docId, x.ln, renderInlineMd(x.text))).join(" ") + "</li>");
      }
      out.push("</ul>");
      continue;
    }

    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("\`\`\`") &&
      !/^#{1,3}\\s+/.test(lines[i]) &&
      !/^\\s*-\\s+/.test(lines[i]) &&
      (pLines.length === 0 || !(lines[i].trim().startsWith("|") && i + 1 < lines.length && /^\\|\\s*[-:]+/.test(lines[i + 1].trim())))
    ) {
      pLines.push({ ln: i + 1, text: lines[i] });
      i++;
    }
    if (!pLines.length) { i++; continue; }
    out.push("<p>" + pLines.map(x => wrapLineInline(docId, x.ln, renderInlineMd(x.text))).join(" ") + "</p>");
  }

  out.push("</div>");
  return out.join("");
}

function renderRawWithLines(docId, rawText) {
  const lines = splitDocLines(rawText);
  const out = ['<div class="raw-doc">'];
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const aids = lineAids(docId, ln);
    const cls = aids.length ? "raw-line covered" : "raw-line";
    const attrs = aids.length ? ' data-aids="' + escapeHtml(aids.join(",")) + '"' : "";
    const badge = aids.length ? '<span class="badge">' + aids.length + "</span>" : "";
    out.push('<div class="' + cls + '" data-doc="' + escapeHtml(docId) + '" data-line="' + ln + '"' + attrs + '><span class="ln">' + ln + '</span><span class="txt">' + (escapeHtml(lines[i]) || " ") + "</span>" + badge + "</div>");
  }
  out.push("</div>");
  return out.join("");
}

function formatRefBadge(refs) {
  const multiDoc = DATA.docs.length > 1;
  return refs.map(r => {
    const prefix = multiDoc ? (r.doc + ":") : "L";
    return r.start === r.end ? prefix + r.start : prefix + r.start + "–" + r.end;
  }).join(", ");
}

function renderDocs() {
  const left = document.getElementById("leftScroll");
  left.innerHTML = DATA.docs.map(d => {
    const totalLines = splitDocLines(d.content).length;
    const coveredCount = Array.from(lineToAssertions.keys()).filter(k => k.startsWith(d.id + ":")).length;
    const body = state.mode === "rendered"
      ? renderMarkdownWithLines(d.id, d.content)
      : renderRawWithLines(d.id, d.content);
    return '<div class="doc-section" id="sec-' + escapeHtml(d.id) + '">' +
      '<div class="doc-banner"><span><strong>' + escapeHtml(d.label) + "</strong>" +
      (d.subtitle ? " · " + escapeHtml(d.subtitle) : "") +
      "</span><span>" + coveredCount + " / " + totalLines + " lines covered</span></div>" +
      body + "</div>";
  }).join("");
  syncLeftHighlights();
}

function syncLeftHighlights() {
  const left = document.getElementById("leftScroll");
  left.querySelectorAll(".active-hit").forEach(el => el.classList.remove("active-hit"));
  if (!state.selectedAssertionIds.size) return;

  const activeLineKeys = new Set();
  for (const aid of state.selectedAssertionIds) {
    const a = assertionById.get(aid);
    if (!a) continue;
    for (const ref of a.refs) {
      for (let ln = ref.start; ln <= ref.end; ln++) activeLineKeys.add(ref.doc + ":" + ln);
    }
  }

  for (const key of activeLineKeys) {
    const idx = key.lastIndexOf(":");
    const doc = key.slice(0, idx);
    const ln = key.slice(idx + 1);
    left.querySelectorAll('[data-doc="' + CSS.escape(doc) + '"][data-line="' + ln + '"]').forEach(el => {
      el.classList.add("active-hit");
    });
  }
}

function scrollToAssertionRefs(assertionIds) {
  const left = document.getElementById("leftScroll");
  for (const aid of assertionIds) {
    const a = assertionById.get(aid);
    if (!a || !a.refs.length) continue;
    for (const ref of a.refs) {
      for (let ln = ref.start; ln <= ref.end; ln++) {
        const el = left.querySelector('[data-doc="' + CSS.escape(ref.doc) + '"][data-line="' + ln + '"]');
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.remove("pulse");
          void el.offsetWidth;
          el.classList.add("pulse");
          return;
        }
      }
    }
  }
}

function matchesSearch(text) {
  if (!state.search) return true;
  return String(text || "").toLowerCase().includes(state.search.toLowerCase());
}

function renderTree() {
  const container = document.getElementById("treeContainer");
  const filterSet = state.filterAssertionIds;
  const banner = document.getElementById("filterBanner");
  const filterLabel = document.getElementById("filterLabel");

  if (filterSet) {
    banner.classList.add("visible");
    filterLabel.textContent = state.filterSourceLabel + " · " + filterSet.size + " assertion" + (filterSet.size === 1 ? "" : "s");
  } else {
    banner.classList.remove("visible");
  }

  const parts = [];
  for (const f of DATA.tree) {
    const scenParts = [];
    for (const s of f.scenarios) {
      const visibleAssertions = s.assertions.filter(a => {
        if (filterSet && !filterSet.has(a.id)) return false;
        if (!state.search) return true;
        return matchesSearch(f.file) || matchesSearch(s.id) || matchesSearch(s.name) || matchesSearch(a.code) || matchesSearch(a.note);
      });
      if (!visibleAssertions.length) continue;

      const isScenOpen = state.openScenarios.has(s.id) || Boolean(filterSet) || Boolean(state.search);
      const isScenSel = state.selectedNode?.type === "scenario" && state.selectedNode.id === s.id;
      const statusHtml = s.status ? '<span class="status-dot ' + escapeHtml(s.status) + '">' + escapeHtml(s.status) + "</span>" : "";
      const promptHtml = s.prompt ? '<div class="scen-prompt">' + escapeHtml(s.prompt) + "</div>" : "";

      const assertHtml = visibleAssertions.map(a => {
        const isSel = state.selectedNode?.type === "assertion" && state.selectedNode.id === a.id;
        const kind = a.kind || "cmd";
        return '<div class="tree-assert ' + (isSel ? "selected" : "") + '" data-aid="' + escapeHtml(a.id) + '">' +
          '<div class="assert-top"><span class="kind-pill kind-' + escapeHtml(kind) + '">' + escapeHtml(kind) + '</span><span class="line-refs">' + escapeHtml(formatRefBadge(a.refs)) + "</span></div>" +
          '<div class="assert-code">' + escapeHtml(a.code) + "</div>" +
          (a.note ? '<div class="assert-note">' + escapeHtml(a.note) + "</div>" : "") +
          "</div>";
      }).join("");

      scenParts.push('<div class="tree-scen ' + (isScenOpen ? "open" : "") + '" data-sid="' + escapeHtml(s.id) + '">' +
        '<div class="tree-scen-head ' + (isScenSel ? "selected" : "") + '" data-sid="' + escapeHtml(s.id) + '">' +
        '<span class="chev">▶</span><span class="scen-name">' + escapeHtml(s.name) + "</span>" + statusHtml +
        '</div><div class="tree-scen-body">' + promptHtml + assertHtml + "</div></div>");
    }

    if (!scenParts.length) continue;
    const isFileOpen = state.openFiles.has(f.id) || Boolean(filterSet) || Boolean(state.search);
    const isFileSel = state.selectedNode?.type === "file" && state.selectedNode.id === f.id;
    const totalAsserts = f.scenarios.reduce((acc, s) => acc + s.assertions.length, 0);

    parts.push('<div class="tree-file ' + (isFileOpen ? "open" : "") + '" data-fid="' + escapeHtml(f.id) + '">' +
      '<div class="tree-file-head ' + (isFileSel ? "selected" : "") + '" data-fid="' + escapeHtml(f.id) + '">' +
      '<span class="chev">▶</span><span class="file-name" title="' + escapeHtml(f.file) + '">' + escapeHtml(f.file) + '</span>' +
      '<span class="count-pill">' + f.scenarios.length + "s · " + totalAsserts + "a</span></div>" +
      '<div class="tree-file-body">' + scenParts.join("") + "</div></div>");
  }

  container.innerHTML = parts.length ? parts.join("") : '<div class="empty-state">No assertions match the current filter.</div>';
}

function selectAssertion(aid, scrollLeft = true, scrollRight = false) {
  const a = assertionById.get(aid);
  if (!a) return;
  state.openFiles.add(a.fileId);
  state.openScenarios.add(a.scenarioId);
  state.selectedNode = { type: "assertion", id: aid };
  state.selectedAssertionIds = new Set([aid]);
  renderTree();
  syncLeftHighlights();
  if (scrollLeft) scrollToAssertionRefs([aid]);
  if (scrollRight) {
    const el = document.querySelector('.tree-assert[data-aid="' + CSS.escape(aid) + '"]');
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("pulse");
      void el.offsetWidth;
      el.classList.add("pulse");
    }
  }
}

function selectScenario(sid) {
  const s = scenarioById.get(sid);
  if (!s) return;
  state.selectedNode = { type: "scenario", id: sid };
  state.selectedAssertionIds = new Set(s.assertions.map(a => a.id));
  renderTree();
  syncLeftHighlights();
  scrollToAssertionRefs(Array.from(state.selectedAssertionIds));
}

function selectFile(fid) {
  const f = fileById.get(fid);
  if (!f) return;
  const aids = f.scenarios.flatMap(s => s.assertions.map(a => a.id));
  state.selectedNode = { type: "file", id: fid };
  state.selectedAssertionIds = new Set(aids);
  renderTree();
  syncLeftHighlights();
  scrollToAssertionRefs(aids);
}

const leftScroll = document.getElementById("leftScroll");
leftScroll.addEventListener("click", (e) => {
  const target = e.target.closest("[data-aids]");
  if (!target) return;
  const aids = target.getAttribute("data-aids").split(",").filter(Boolean);
  if (!aids.length) return;
  const docId = target.getAttribute("data-doc");
  const ln = target.getAttribute("data-line");
  const label = (docById.get(docId)?.label || docId) + " L" + ln;

  if (aids.length === 1) {
    state.filterAssertionIds = null;
    state.filterSourceLabel = "";
    selectAssertion(aids[0], false, true);
  } else {
    state.filterAssertionIds = new Set(aids);
    state.filterSourceLabel = "Filtered by " + label;
    state.selectedNode = null;
    state.selectedAssertionIds = new Set(aids);
    renderTree();
    syncLeftHighlights();
    document.getElementById("rightScroll").scrollTo({ top: 0, behavior: "smooth" });
  }
});

leftScroll.addEventListener("mouseover", (e) => {
  const target = e.target.closest("[data-aids]");
  document.querySelectorAll(".tree-assert.hover-preview").forEach(el => el.classList.remove("hover-preview"));
  if (!target) return;
  for (const aid of target.getAttribute("data-aids").split(",").filter(Boolean)) {
    const el = document.querySelector('.tree-assert[data-aid="' + CSS.escape(aid) + '"]');
    if (el) el.classList.add("hover-preview");
  }
});

const treeContainer = document.getElementById("treeContainer");
treeContainer.addEventListener("click", (e) => {
  const assertEl = e.target.closest(".tree-assert");
  if (assertEl) { selectAssertion(assertEl.getAttribute("data-aid"), true, false); return; }

  const scenHead = e.target.closest(".tree-scen-head");
  if (scenHead) {
    const sid = scenHead.getAttribute("data-sid");
    if (state.openScenarios.has(sid)) state.openScenarios.delete(sid);
    else state.openScenarios.add(sid);
    if (e.target.classList.contains("chev")) renderTree();
    else selectScenario(sid);
    return;
  }

  const fileHead = e.target.closest(".tree-file-head");
  if (fileHead) {
    const fid = fileHead.getAttribute("data-fid");
    if (state.openFiles.has(fid)) state.openFiles.delete(fid);
    else state.openFiles.add(fid);
    if (e.target.classList.contains("chev")) renderTree();
    else selectFile(fid);
  }
});

treeContainer.addEventListener("mouseover", (e) => {
  const assertEl = e.target.closest(".tree-assert");
  leftScroll.querySelectorAll(".hover-preview").forEach(el => el.classList.remove("hover-preview"));
  if (!assertEl) return;
  const a = assertionById.get(assertEl.getAttribute("data-aid"));
  if (!a) return;
  for (const ref of a.refs) {
    for (let ln = ref.start; ln <= ref.end; ln++) {
      leftScroll.querySelectorAll('[data-doc="' + CSS.escape(ref.doc) + '"][data-line="' + ln + '"]').forEach(el => {
        el.classList.add("hover-preview");
      });
    }
  }
});

document.getElementById("btnModeRendered").addEventListener("click", () => {
  state.mode = "rendered";
  document.getElementById("btnModeRendered").classList.add("active");
  document.getElementById("btnModeRaw").classList.remove("active");
  renderDocs();
});
document.getElementById("btnModeRaw").addEventListener("click", () => {
  state.mode = "raw";
  document.getElementById("btnModeRaw").classList.add("active");
  document.getElementById("btnModeRendered").classList.remove("active");
  renderDocs();
});
document.getElementById("btnTheme").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  document.documentElement.setAttribute("data-theme", cur === "dark" ? "light" : "dark");
});
document.getElementById("btnExpandAll").addEventListener("click", () => {
  for (const f of DATA.tree) {
    state.openFiles.add(f.id);
    for (const s of f.scenarios) state.openScenarios.add(s.id);
  }
  renderTree();
});
document.getElementById("btnCollapseAll").addEventListener("click", () => {
  state.openFiles.clear();
  state.openScenarios.clear();
  renderTree();
});
document.getElementById("btnClearSel").addEventListener("click", () => {
  state.selectedNode = null;
  state.selectedAssertionIds.clear();
  state.filterAssertionIds = null;
  state.filterSourceLabel = "";
  state.search = "";
  document.getElementById("searchInput").value = "";
  renderTree();
  syncLeftHighlights();
});
document.getElementById("btnClearFilter").addEventListener("click", () => {
  state.filterAssertionIds = null;
  state.filterSourceLabel = "";
  state.selectedAssertionIds.clear();
  renderTree();
  syncLeftHighlights();
});
document.getElementById("searchInput").addEventListener("input", (e) => {
  state.search = e.target.value.trim();
  renderTree();
});

document.getElementById("pageTitle").textContent = DATA.title;
document.getElementById("statsPill").textContent =
  DATA.tree.length + " files · " + scenarioById.size + " scenarios · " + assertionById.size + " assertions · " + lineToAssertions.size + " covered lines";

if (DATA.docs.length > 1) {
  const jumpEl = document.getElementById("docJumpBtns");
  for (const d of DATA.docs) {
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    btn.textContent = d.label;
    btn.addEventListener("click", () => {
      document.getElementById("sec-" + d.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    jumpEl.appendChild(btn);
  }
}

renderDocs();
renderTree();
</script>
</body>
</html>
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, "utf8");
console.log(
  `Built ${outPath} (${docs.length} doc(s), ${tree.length} file(s), ${totalScenarios} scenario(s), ${totalAssertions} assertion(s), ${coveredKeys.size} covered line(s))`
);

function escapeAttr(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
