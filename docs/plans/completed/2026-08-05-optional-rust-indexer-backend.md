# Execution Plan: Optional Rust Indexer Backend

Date: 2026-08-05

## Status

Completed

## Outcome

Add an optional in-process `napi-rs` backend for batched Unity YAML reference
and Addressables extraction while preserving the existing Node implementation,
graph contract, incremental behavior, and SQLite publication path.

## Context

- The Node indexer already performs concurrent filesystem I/O but synchronous
  reference and Addressables parsing still executes on the JavaScript thread.
- `rust/uasset-ref-extractor` proves reference-extraction parity for the
  controlled fixture, but its subprocess benchmark is dominated by startup and
  NDJSON transport overhead.
- Project configuration is owned by `.asset-memory/config.json`, parsed through
  `src/config/project-config.ts`.
- Index orchestration and atomic database publication remain authoritative in
  `src/indexer/index-project.ts` and `src/store/graph-store.ts`.

## Scope

In scope:

- Preserve the Node extraction implementation as the reference and fallback.
- Add `node`, `rust`, and `auto` backend selection through project config and
  CLI override.
- Load a Rust native addon lazily so ordinary Node installs remain usable.
- Batch physical asset paths and resolver targets into one native call per
  extraction phase.
- Parse references and Addressables in Rust with deterministic output ordering.
- Record the selected backend in the index summary and SQLite metadata.
- Add Node/Rust parity tests and full-process benchmark coverage for project,
  embedded-package, and external local-package assets.
- Package supported native artifacts as optional platform dependencies.

Out of scope:

- Moving package discovery, incremental reconciliation, or SQLite ownership to
  Rust in this phase.
- Parallel SQLite writes.
- Making Rust the default before parity and full-process benchmark evidence.
- Requiring a Rust toolchain for users who select the Node backend.

## Approach

1. Extend configuration and CLI parsing with an explicit backend contract.
2. Refactor extraction behind a backend interface without changing Node output.
3. Convert the Rust extractor into a reusable core and `napi-rs` addon.
4. Port Addressables parsing and return deterministic batched results.
5. Add lazy native loading with strict `rust` and fallback-capable `auto`
   semantics.
6. Add parity and backend-selection tests.
7. Extend the benchmark fixture to include package/submodule-shaped roots and
   compare fresh and incremental end-to-end indexing.
8. Add release/build documentation and supported-target packaging.

## Risks And Recovery

- Native object conversion can erase parser gains. Mitigation: pass one batch
  of source paths and resolver targets, then benchmark total index time.
- Native output can drift from Node semantics. Mitigation: compare complete
  graph snapshots, warnings, Addressables, and index summaries.
- A missing platform binary can break installation. Mitigation: lazy optional
  loading; `auto` falls back to Node while explicit `rust` fails clearly.
- Rayon plus libuv can oversubscribe the CPU. Mitigation: use one native task
  with a bounded dedicated Rayon pool.
- Recovery: set `indexerBackend` to `node`; no schema or database migration is
  introduced.

## Progress

- [x] Define native ownership boundary and fallback policy.
- [x] Add config and CLI backend selection with tests.
- [x] Refactor Node extraction behind a backend interface.
- [x] Add the `napi-rs` batched extraction addon.
- [x] Port Addressables parsing and prove output parity.
- [x] Add full-process package/submodule benchmark coverage.
- [x] Document build, installation, fallback, and release behavior.
- [x] Run TypeScript, Rust, native-addon, parity, build, and benchmark checks.

## Decisions

- 2026-08-05: Keep Node as the default during the experimental native phase.
- 2026-08-05: Explicit `rust` selection fails when the addon is unavailable;
  only `auto` may fall back to Node.
- 2026-08-05: Keep SQLite serialized and Node-owned for the first native phase.
- 2026-08-05: Use an in-process `napi-rs` addon, not a per-run subprocess.
- 2026-08-05: Controlled full-process results support keeping Node as default:
  Rust improved fresh `indexProject` total time by 16.6% and fresh CLI time by
  16.2%. One-file incremental totals were within 0.2%, while the native
  extraction step itself retained about 0.7 ms of call-boundary overhead.

## Validation

- `npm ci` passed with the not-yet-published native packages remaining optional.
- `npm run typecheck` passed.
- `npm test` passed: 43 files and 321 tests.
- `npm run build` and `npm run build:native` passed.
- Rust formatting, 10 extractor tests, native crate tests, and Clippy passed.
- `npm run test:native` passed direct and CLI-process graph parity across
  project, embedded-package, external local-package, and Addressables assets.
- The 2,001-asset, five-run benchmark passed complete graph parity. Rust was
  16.6% faster for fresh `indexProject` total time and 16.2% faster from fresh
  CLI startup to exit.
- Workflow YAML parsing, npm package dry runs, generated platform-package
  layout, and `git diff --check` passed.

## Result

The optional Rust backend is implemented without replacing Node discovery,
incremental reconciliation, SQLite ownership, or the default parser. Windows
x64 executed locally. Linux x64 GNU, macOS x64, and macOS arm64 build and
execution are release-gating CI checks because the current validation host is
Windows.
