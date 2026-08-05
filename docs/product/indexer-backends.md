# Indexer Backends

The indexer supports two extraction implementations: the default TypeScript
implementation and an optional in-process Rust implementation. Backend
selection changes YAML reference and Addressables parsing only. Package
discovery, incremental reconciliation, SQLite writes, and atomic index
publication remain in Node for both backends.

## Backend Selection

| Value | Behavior |
| --- | --- |
| `node` | Always use the TypeScript extractor. This is the default. |
| `rust` | Require a compatible native addon. Fail clearly if it cannot load. |
| `auto` | Use Rust when the addon loads; otherwise fall back to Node. |

Set the project default in `.asset-memory/config.json`:

```json
{
  "indexerBackend": "rust"
}
```

Override it for one CLI run:

```bash
unity-asset-reference-mcp-index index /path/to/UnityProject --backend rust
```

The CLI prints the backend actually used. The index also records it as
`index_meta.indexer_backend`.

## Installing From npm

The normal package remains the only package users need to request:

```bash
npm install unity-asset-reference-mcp
```

Its optional dependency chain installs the native loader and the one binary
package matching the current operating system and CPU. Non-matching platform
packages are skipped by npm.

| Platform | Rust target | Native package |
| --- | --- | --- |
| Windows x64 | `x86_64-pc-windows-msvc` | `unity-asset-reference-mcp-native-win32-x64-msvc` |
| Linux x64 glibc | `x86_64-unknown-linux-gnu` | `unity-asset-reference-mcp-native-linux-x64-gnu` |
| macOS Intel | `x86_64-apple-darwin` | `unity-asset-reference-mcp-native-darwin-x64` |
| macOS Apple Silicon | `aarch64-apple-darwin` | `unity-asset-reference-mcp-native-darwin-arm64` |

Do not install with `--omit=optional` when Rust is required. If optional
dependencies are disabled in npm configuration, install with
`--include=optional`.

Unsupported platforms can still use the Node backend. `auto` also makes a
missing, incompatible, or omitted native package non-fatal by selecting Node.

## Cargo Does Not Build Automatically

Having Rust and Cargo installed does not make `indexerBackend: "rust"` work by
itself. The published npm package does not run Cargo during installation, and
the main package does not contain the Rust crate source.

This is intentional. Automatic native compilation during `npm install` would
require a compiler toolchain and platform SDK, increase installation time, and
make an otherwise portable Node installation depend on native build health.

To build the addon locally, use a repository checkout:

```bash
npm install
npm run build
npm run build:native
node dist/cli/main.js index /path/to/UnityProject --backend rust
```

This requires Node.js 20 or newer, a stable Rust toolchain, and the native build
tools required by the host platform. `npm run build:native` writes the host
`.node` binary under `rust/uasset-ref-native/`; the development loader checks
that location after checking for the optional npm package.

## Failure And Fallback Behavior

- Explicit `rust` selection throws `NativeBackendUnavailableError` before
  scanning when no compatible addon can load.
- `auto` catches addon-loading failure and continues with Node.
- `node` never attempts to load the native addon.
- Changing backends does not change the database schema or require migration.

For production automation, use `rust` when native execution is mandatory and
the failure should stop the job. Use `auto` when completing the index is more
important than requiring native execution.

## Verification And Troubleshooting

Run a forced index and check the reported backend:

```bash
unity-asset-reference-mcp-index index /path/to/UnityProject --force --backend rust
```

If Rust is unavailable:

1. Confirm the OS and CPU are in the supported table.
2. Confirm optional dependencies were not omitted.
3. Run `npm ls unity-asset-reference-mcp-native` to inspect the loader package.
4. For a source checkout, rerun `npm run build:native` and inspect its error.
5. Select `auto` or `node` to recover without changing the graph schema.

Rust provides the clearest benefit on fresh or YAML-heavy indexes. Small
incremental runs are dominated by scanning and database lifecycle costs. See
the [native backend benchmark](../benchmarks/2026-08-05-native-indexer-backend.md)
for the controlled comparison.
