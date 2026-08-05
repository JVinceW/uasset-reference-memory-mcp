# Native Indexer Backend Benchmark

Date: 2026-08-05

## Purpose

Compare the existing Node extraction path with the optional in-process Rust
`napi-rs` backend across the complete index lifecycle and package-discovery
roots. This is a controlled-fixture result, not a prediction for every Unity
project or storage device.

## Environment

| Field | Value |
| --- | --- |
| OS | Windows, PowerShell |
| Node | `v24.18.0` |
| Rust | `rustc 1.94.1` |
| CPU | 12th Gen Intel Core i7-12700K |
| Concurrency | 8 |
| Measured runs | 5 after one warm-up per backend |

## Fixture

The harness creates 2,001 Unity assets across:

- project `Assets`;
- an embedded UPM package;
- an external local `file:` UPM package representing the submodule workflow;
- one Addressables group with one entry.

The resulting graph contains 2,003 nodes including built-ins, 1,998 edges, one
unresolved Addressables script reference, and one Addressables entry.

Complete exported graph parity passed for direct `indexProject` runs and fresh
CLI-process runs.

## Results

Median timings in milliseconds:

| Scenario | Node total | Rust total | Node extraction | Rust extraction | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| Fresh `indexProject` | 237.9 | 198.3 | 70.7 | 25.6 | Rust total 16.6% faster |
| Incremental, no change | 142.8 | 145.3 | 0.005 | 0.005 | Scan-bound; totals within 1.8% |
| Incremental, one local-package asset changed | 147.8 | 148.1 | 0.38 | 1.08 | Totals within 0.2% |

Fresh process startup through CLI exit:

| Backend | Median | Min | Max |
| --- | ---: | ---: | ---: |
| Node | 391.4 ms | 356.8 ms | 399.7 ms |
| Rust | 328.2 ms | 321.4 ms | 341.7 ms |

The native backend materially improves batched fresh extraction by 63.7%.
Process startup, scanning, and serialized SQLite writes reduce the fresh
CLI-process gain to 16.2% on this fixture. Native task and JSON-boundary setup
is more expensive than Node parsing for a one-file incremental update, but the
approximately 0.7 ms extraction difference is hidden by the scan-dominated
total lifecycle.

## Decision

- Keep `node` as the default.
- Ship Rust as an optional explicit backend for fresh or YAML-heavy indexing.
- Keep `auto` as availability-based fallback, not an unmeasured workload
  heuristic.
- Do not move SQLite writes to parallel execution.
- Re-run this harness on a valid real project before changing the default.

## Commands

```text
npm run build
npm run build:native
npm run benchmark:indexer-backends
```
