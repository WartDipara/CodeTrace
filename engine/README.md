# @codetrace/engine

This Node.js package analyzes saved source files without starting an editor. The analysis worker has no dependency on React, Electron or an HTTP server.

## Install

Use Node.js 22.12 or a later 22.x release and a local Go toolchain. Run `npm ci` and `npm run build:go` from the workspace root. To use the engine separately, copy this directory and run `npm install` and `npm run build:go` inside it. Rebuild the Go helper for each target platform. A missing helper generates a diagnostic and leaves Go calls unindexed.

## Read a workspace

The following example runs from the parent directory. Workspace consumers can also use `require('@codetrace/engine')`.

~~~js
const engine = require('./engine');

async function inspect(folders, signal) {
  const { preview } = await engine.run(folders, { preview: true, signal });
  const result = await engine.run(folders, { onProgress: console.log, signal });
  return {
    roots: preview.roots,
    hash: result.snapshot.hash,
    summary: result.reportSummary,
    report: result.reportText,
    reportError: result.reportError,
  };
}
~~~

Each call to `run` owns a worker and accepts an AbortSignal. Analysis failures reject the promise. A report encoding failure leaves the snapshot available and sets `reportError`. Library calls write no report automatically. Keep the last valid snapshot until a new scan has succeeded.

For in-process use, `preview(paths)` returns a directory inventory synchronously and `workspace(paths, progress)` returns a promise for a snapshot. The snapshot includes source text. Treat snapshots as private project data.

## Generate a report

Use `reports.report(snapshot)` followed by `reports.encode(report)` to generate a `codetrace.graph` v1 document. Use `await reports.save(file, text, snapshot.roots)` to create a new JSON file outside the scanned projects. Existing files are protected by default.

From this directory, run `node cli.cjs <folder> [more-folders] --report <new-file.json>`. Without an explicit destination, the CLI updates the report in the user's configuration directory. Use `--ai-json` to print the graph or `--json` to print the full snapshot.

## Interpretation

The engine combines the TypeScript compiler, Go type information, local Tree-sitter grammars and saved Creator metadata. It never executes project scripts. Read diagnostics and the certainty field before using a relationship. Symbol references supplement explicit edges. A reference alone does not establish a function call. Node and file identifiers in reports are local to one snapshot.
