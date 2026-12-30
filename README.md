# CodeTrace Studio 0.4.2

CodeTrace Studio is a read-only code and project graph explorer. The Electron application and local web service share one React and TypeScript interface, one session implementation and one offline [analysis engine](engine/README.md).

## Run the application

Keep the entire `dist/CodeTrace Studio 0.4.2` folder together. The unsigned Windows x64 release includes the runtime, parsers and Go helper.

- Run **CodeTrace Studio.exe** for the desktop application.
- Run **CodeTrace Web.cmd** for browser access on the same computer. Leave the terminal open and press Ctrl+C to stop the service. If the browser does not open, use the complete link in the terminal. Set `CT_NO_BROWSER=1` to print the link without opening a browser.
- The service binds to 127.0.0.1 on an available port. Keep the launch URL private. Its token grants access to local project data. Do not forward the port. Each browser tab has its own snapshot. Idle sessions expire after two hours.

All application messages, UI labels and diagnostics are in English. The Windows launcher prints plain ASCII so the URL and shutdown instructions remain readable on legacy consoles. Imported paths, symbols and source text retain their original Unicode characters. Existing `.ctstudio` manifests remain compatible. The desktop application can read recent folders from CocosTrace Studio on first use. It saves new settings separately and leaves historical reports in place.

## Inspect a project

1. Select one or more local project directories and check the directory preview and language counts. A single folder becomes the root. Multiple folders share one virtual parent. Removing a folder from the preview leaves its contents intact.
2. Save a new `.ctstudio` file outside the imported projects to reuse the folder list. Paths are relative when possible. The sample `G7.ctstudio` refers to adjacent `G7-client` and `G7-server` directories.
3. Start analysis. Browse the tree or category list, filter by language, or press **Ctrl+K** to search for a symbol such as `renameOffline`. Double-click a graph node to open source and inspect highlighted definitions and uses. Right-click to center the graph on that node. The evidence list links individual sites to the saved text.
4. Switch between calls, structure and all relationships. Expand a single branch or change the depth for the whole tree. A back edge ends only its current path. Independent branches can share a descendant. Dashed edges indicate possible relationships. Hover over a node to follow incident edges.
5. Use the overview to inspect directed file dependencies, cross-file calls or the ownership hierarchy. Double-click groups to drill down and press **Esc** to go back. The file overview and JSON report share the logic for supplemental symbol references.
6. Resize panels with the dividers. Drag the lower-right handle of a node or file frame to resize it. Double-click the handle to reset it. The legend identifies node kinds by name, icon and color.

| Shortcut | Action |
| --- | --- |
| Mouse wheel, drag background, F | Zoom, pan, fit |
| G, Ctrl+B | Toggle the overview or the explorer |
| Ctrl+click, Ctrl+T | Open a node in a new tab or duplicate the current graph |
| Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+W | Next, previous or close tab |
| Alt+Left, Alt+Right | Navigate history |
| F3, Shift+F3 | Next or previous source location |
| F5 | Rescan saved files |

Use the toolbar when the browser reserves a shortcut. Tabs keep independent navigation, expansion, size and zoom state. Rescanning rebuilds the tabs. The application restores a compatible view only when the input hash matches.

## Analysis coverage

| Languages | Analysis |
| --- | --- |
| TypeScript and JavaScript, including TSX and JSX | TypeScript compiler declarations, modules, calls, overload implementations, accessors and selected event patterns. The root tsconfig.json takes priority over jsconfig.json. Explicit files and required imports can override exclusions. |
| Go | Local packages and modules, types, functions and methods via go/parser and go/types. The helper does not download modules. |
| C and C++ | Header references, namespaces, structures, classes and visible calls. Nearby source files guide the choice of grammar for .h files. |
| C# and Java | Imports, namespaces or packages, types, inheritance and method calls. |
| Lua | Literal require paths, common exports, functions and table methods. |
| Python | Imports, aliases, classes, functions and selected instance calls. |
| Cocos Creator 3.x | Saved scenes and prefabs, asset metadata, script bindings, selected callbacks and event registrations. The G7 reference project uses Creator 3.8.8. |

The six languages outside the TypeScript and Go analyzers use local Tree-sitter grammars. Candidate matches use scope, module, receiver and argument information. Ambiguous calls can remain unresolved. Macros, templates, build tags, reflection, dynamic paths, runtime injection and prefab overrides can change behavior. Cross-language bridges, network calls and RPC mappings require separate verification. An absent edge is insufficient evidence to delete code.

The engine reads saved UTF-8 files without executing project scripts. It skips links and common dependency, cache and build directories during enumeration. The TypeScript compiler can still read required declarations. Binary assets use metadata. File inventories and indexed content digests are checked again before accepting a scan. This check cannot freeze the filesystem. Save edits and rescan after external changes.

The preview allows up to 80,000 entries per root. Local trees display up to 520 path positions. Refocus a node to explore deeper paths. Source files over 5,000 lines display a window around the selected location. Review diagnostics for incomplete input and unresolved targets.

## Reports and recovery

The desktop application and CLI update the workspace report under the user configuration directory, normally `%APPDATA%/CodeTrace Studio/reports` on Windows. The web service uses the separate `web` subdirectory. Applications keep source text in the active snapshot. Failed or cancelled scans preserve the previous committed result. A report save failure leaves the analyzed snapshot available. If encoding succeeded, export a copy to a new JSON file outside the project.

The `codetrace.graph` v1 report covers the entire snapshot before display filters. Start with `guide` and `summary`. Each directed pair in `fileRelations` lists zero-based indices into `relations`. Endpoints refer to `nodes`. Follow `parent` for ownership and `files` for project-relative paths. Lines and columns are one-based. Column offsets and lengths use UTF-16 code units. A `ref` records a symbol use. Check `certainty` before relying on a candidate. Cycle lists contain strongly connected components that can include candidate edges. Earlier `cocostrace.graph` v1 reports use the same graph structure.

Reports omit full source text. Names, paths and diagnostics can still reveal private information. Review disclosure permissions before sharing. The application never uploads reports automatically.

## Develop and verify

Use Node.js 22.12 or a newer 22.x release, npm and a local Go toolchain. Reinstall dependencies and rebuild the helper after changing platforms. Desktop packaging targets the current OS. macOS and Linux packages require testing on their respective systems.

~~~powershell
npm ci
npm run build:go
npm start
npm run web
npm run web:serve -- --open --workspace=G7.ctstudio
npm run analyze -- ..\G7-client ..\G7-server
npm run package
~~~

The web service accepts `--port=<number>`. The CLI accepts `--report <new-file.json>` and `--ai-json` for report output. The `--json` option writes the full snapshot, including private source text, to standard output.

~~~powershell
npx playwright-core install chromium
npm run test:all
~~~

The full suite checks formatting, builds the helper and UI, runs Node tests, exercises Chromium and launches Electron. The G7 integration checks run when both adjacent G7 projects are present and report a skip otherwise. Run `npm run test:desktop` to require the G7 desktop scenario, including the offline rename example. To exercise the packaged executable, pass its full path as shown below.

~~~powershell
$exe = (Get-Item '.\dist\CodeTrace Studio 0.4.2\CodeTrace Studio.exe').FullName
node test/workbench.cjs - $exe
node test/languages-desktop.cjs $exe
node test/desktop.cjs ..\G7-client $exe
~~~

Each test process owns a temporary workspace and profile. Desktop failures retain screenshots in `test-output`. Set `CT_SCREENSHOTS=1` to retain successful captures.

## Source conventions

Use English identifiers, test names, comments and developer documentation. Keep interface text in the English resources. Use escaped Unicode in test fixtures to exercise international input. Use UTF-8, `npm run format` and `gofmt -w engine/goscan.go`.

- [engine](engine/README.md) provides the independent Node.js API, parsers, worker and report generator.
- [host/session.cjs](host/session.cjs) manages previews, saved workspaces, revisions and exports.
- [desktop](desktop/main.cjs) and [web](web/server.cjs) provide native and local HTTP adapters.
- [ui](ui/main.tsx) renders the shared application. The editor, layout, routing and source modules handle canvas interaction and highlighting.
