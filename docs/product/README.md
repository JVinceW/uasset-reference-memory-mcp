# Product Docs

This directory contains the product's current, human-readable contracts. Keep
files scoped to real product domains; do not create placeholder domains merely
to fill the directory.

## Current Product Contracts

- `symphony-web-ui-controller.md` - Local Web UI controller for Harness Symphony
  task execution, review, dependency blocking, Codex event logs, PR review, and
  sync.
- `reindexing-workflow.md` - Practical `index_project` refresh, recovery, and
  GUID-identity workflow for users and agents.
- `indexer-backends.md` - Node and Rust backend selection, npm native packages,
  local Cargo builds, fallback behavior, and supported platforms.

## Update Rule

When behavior changes:

1. Update the affected product doc.
2. Update or create a story packet or execution plan when the work needs
   durable coordination.
3. Record validation evidence in the changed documentation, plan, test output,
   or Git history.
4. Record a decision if the change affects architecture, scope, risk, or a
   previously settled product rule.
