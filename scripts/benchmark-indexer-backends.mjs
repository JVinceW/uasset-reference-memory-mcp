import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { indexProject } from "../dist/indexer/index-project.js";
import { GraphStore } from "../dist/store/graph-store.js";
import { exportGraphJson } from "../dist/snapshot/json-export.js";
import { mapWithConcurrency } from "../dist/util/async.js";

const assetCount = Number(process.argv[2] ?? 2000);
const measuredRuns = Number(process.argv[3] ?? 5);
const benchmarkRoot = join(tmpdir(), `uasset-reference-mcp-backend-bench-${assetCount}`);
const fixtureRoot = join(benchmarkRoot, "fixture");
const assetsRoot = join(fixtureRoot, "Assets");
const embeddedRoot = join(fixtureRoot, "Packages", "com.bench.embedded");
const localRoot = join(benchmarkRoot, "external", "com.bench.local");
const roots = [assetsRoot, embeddedRoot, localRoot];

await rm(benchmarkRoot, { recursive: true, force: true });
await Promise.all(roots.map((root) => mkdir(root, { recursive: true })));
await writeFile(
  join(fixtureRoot, "Packages", "manifest.json"),
  JSON.stringify({ dependencies: { "com.bench.local": "file:../../external/com.bench.local" } }),
);
await writeFile(
  join(embeddedRoot, "package.json"),
  JSON.stringify({ name: "com.bench.embedded", version: "1.0.0" }),
);
await writeFile(
  join(localRoot, "package.json"),
  JSON.stringify({ name: "com.bench.local", version: "1.0.0" }),
);

const assetRecords = Array.from({ length: assetCount }, (_, index) => {
  const rootIndex = Math.min(2, Math.floor((index * 3) / assetCount));
  return { index, root: roots[rootIndex] };
});
await mapWithConcurrency(assetRecords, 32, async ({ index, root }) => {
  await writePrefab(root, index, 0);
});

const groupGuid = "f".repeat(32);
const groupPath = join(assetsRoot, "BenchmarkGroup.asset");
await writeFile(groupPath, addressableGroup(groupGuid, guidFor(1)));
await writeFile(`${groupPath}.meta`, meta(groupGuid, "NativeFormatImporter"));

const modes = ["node", "rust"];
const fresh = Object.fromEntries(modes.map((mode) => [mode, []]));
const noChange = Object.fromEntries(modes.map((mode) => [mode, []]));
const changed = Object.fromEntries(modes.map((mode) => [mode, []]));
const processFresh = Object.fromEntries(modes.map((mode) => [mode, []]));

for (const mode of modes) {
  await runIndex(mode, join(benchmarkRoot, `warm-${mode}.db`), true);
}

const activeDb = {};
for (let iteration = 0; iteration < measuredRuns; iteration += 1) {
  const order = iteration % 2 === 0 ? modes : [...modes].reverse();
  for (const mode of order) {
    const dbPath = join(benchmarkRoot, `fresh-${mode}-${iteration}.db`);
    fresh[mode].push(await runIndex(mode, dbPath, true));
    activeDb[mode] = dbPath;
  }
}

for (let iteration = 0; iteration < measuredRuns; iteration += 1) {
  const order = iteration % 2 === 0 ? modes : [...modes].reverse();
  for (const mode of order) {
    noChange[mode].push(await runIndex(mode, activeDb[mode], false));
  }
}

const changedRecord = assetRecords.at(-1);
for (let iteration = 1; iteration <= measuredRuns; iteration += 1) {
  await writePrefab(changedRecord.root, changedRecord.index, iteration);
  const changedPath = join(changedRecord.root, `Asset${changedRecord.index}.prefab`);
  const timestamp = new Date(Date.now() + iteration * 2000);
  await utimes(changedPath, timestamp, timestamp);
  for (const mode of iteration % 2 === 0 ? [...modes].reverse() : modes) {
    changed[mode].push(await runIndex(mode, activeDb[mode], false));
  }
}

const nodeGraph = graphFor(activeDb.node);
const rustGraph = graphFor(activeDb.rust);
nodeGraph.meta.indexedAt = null;
rustGraph.meta.indexedAt = null;
const graphParity = JSON.stringify(nodeGraph) === JSON.stringify(rustGraph);
if (!graphParity) throw new Error("Node and Rust graph exports differ");

for (const mode of modes) {
  await runCli(mode, join(benchmarkRoot, `process-warm-${mode}.db`));
}
const processDb = {};
for (let iteration = 0; iteration < measuredRuns; iteration += 1) {
  const order = iteration % 2 === 0 ? modes : [...modes].reverse();
  for (const mode of order) {
    const dbPath = join(benchmarkRoot, `process-fresh-${mode}-${iteration}.db`);
    processFresh[mode].push(await runCli(mode, dbPath));
    processDb[mode] = dbPath;
  }
}
const processNodeGraph = graphFor(processDb.node);
const processRustGraph = graphFor(processDb.rust);
processNodeGraph.meta.indexedAt = null;
processRustGraph.meta.indexedAt = null;
const processGraphParity = JSON.stringify(processNodeGraph) === JSON.stringify(processRustGraph);
if (!processGraphParity) throw new Error("Node and Rust CLI graph exports differ");

const results = {};
for (const mode of modes) {
  results[mode] = {
    fresh: summarize(fresh[mode]),
    incrementalNoChange: summarize(noChange[mode]),
    incrementalChangedLocalPackage: summarize(changed[mode]),
    userObservedFresh: summarizeProcess(processFresh[mode]),
  };
}

console.log(JSON.stringify({
  fixtureRoot,
  assetCount: assetCount + 1,
  measuredRuns,
  roots: {
    project: assetsRoot,
    embeddedPackage: embeddedRoot,
    externalLocalPackage: localRoot,
  },
  graphParity,
  processGraphParity,
  graphCounts: nodeGraph.meta,
  results,
}, null, 2));

async function runIndex(backend, dbPath, force) {
  const started = performance.now();
  const summary = await indexProject(fixtureRoot, {
    dbPath,
    force,
    concurrency: 8,
    backend,
  });
  return {
    elapsedMs: performance.now() - started,
    timings: summary.timings,
    assetCount: summary.assetCount,
    edgeCount: summary.edgeCount,
    unresolvedCount: summary.unresolvedCount,
    warnings: summary.warnings,
    changes: {
      added: summary.added,
      updated: summary.updated,
      removed: summary.removed,
      unchanged: summary.unchanged,
    },
  };
}

async function runCli(backend, dbPath) {
  const started = performance.now();
  const output = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      join(process.cwd(), "dist", "cli", "main.js"),
      "index",
      fixtureRoot,
      "--db",
      dbPath,
      "--force",
      "--concurrency",
      "8",
      "--backend",
      backend,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      const out = Buffer.concat(stdout).toString("utf8");
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8") || out || `CLI exited with ${code}`));
        return;
      }
      resolve(out);
    });
  });
  if (!output.includes(`backend:    ${backend}`)) {
    throw new Error(`CLI did not report the requested ${backend} backend`);
  }
  return { elapsedMs: performance.now() - started };
}

function summarize(runs) {
  return {
    medianElapsedMs: median(runs.map((run) => run.elapsedMs)),
    medianTotalMs: median(runs.map((run) => run.timings.totalMs)),
    medianScanMs: median(runs.map((run) => run.timings.scanMs)),
    medianExtractionMs: median(runs.map((run) => run.timings.extractionMs)),
    medianWriteMs: median(runs.map((run) => run.timings.writeMs)),
    minElapsedMs: Math.min(...runs.map((run) => run.elapsedMs)),
    maxElapsedMs: Math.max(...runs.map((run) => run.elapsedMs)),
    finalCounts: {
      assets: runs.at(-1).assetCount,
      edges: runs.at(-1).edgeCount,
      unresolved: runs.at(-1).unresolvedCount,
      warnings: runs.at(-1).warnings.length,
    },
    changes: runs.map((run) => run.changes),
  };
}

function summarizeProcess(runs) {
  return {
    medianElapsedMs: median(runs.map((run) => run.elapsedMs)),
    minElapsedMs: Math.min(...runs.map((run) => run.elapsedMs)),
    maxElapsedMs: Math.max(...runs.map((run) => run.elapsedMs)),
  };
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function graphFor(dbPath) {
  const store = GraphStore.open(dbPath);
  try {
    return exportGraphJson(store);
  } finally {
    store.close();
  }
}

async function writePrefab(root, index, revision) {
  const target = index === 0 ? "0".repeat(32) : guidFor(index - 1);
  const assetPath = join(root, `Asset${index}.prefab`);
  await writeFile(
    assetPath,
    `%YAML 1.1\nPrefab:\n  m_Target: {fileID: 100100000, guid: ${target}, type: 3}\n  revision: ${revision}\n`,
  );
  await writeFile(`${assetPath}.meta`, meta(guidFor(index), "PrefabImporter"));
}

function meta(guid, importer) {
  return `fileFormatVersion: 2\nguid: ${guid}\n${importer}:\n  externalObjects: {}\n`;
}

function guidFor(index) {
  return index.toString(16).padStart(32, "0");
}

function addressableGroup(assetGuid, entryGuid) {
  return [
    "%YAML 1.1",
    "MonoBehaviour:",
    "  m_Script: {fileID: 11500000, guid: bbb281ee3bf0b054c82ac2347e9e782c, type: 3}",
    "  m_Name: Benchmark",
    `  m_GUID: ${"e".repeat(32)}`,
    "  m_SerializeEntries:",
    `  - m_GUID: ${entryGuid}`,
    "    m_Address: benchmark/asset",
    "    m_ReadOnly: 0",
    "    m_Labels:",
    "    - benchmark",
    `  m_AssetGuidForFixture: ${assetGuid}`,
  ].join("\n");
}
