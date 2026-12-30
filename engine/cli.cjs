'use strict';
const messages = require('./en.json');
const path = require('node:path');
const { workspace } = require('./workspace.cjs');
const reports = require('./report.cjs');
(async () => {
  try {
    const args = process.argv.slice(2);
    const index = args.indexOf('--report');
    const file = index >= 0 ? args.splice(index, 2)[1] : null;
    if (index >= 0 && !file) throw new Error(messages.reportPathRequired);
    const roots = args.filter((s) => !['--json', '--ai-json'].includes(s));
    if (!roots.length) throw new Error(messages.cliUsage);
    const result = await workspace(roots, (s) => console.error(s));
    const { stats, edges, refs, nodes, issues, hash } = result;
    const text = reports.encode(reports.report(result));
    const folder = path.join(reports.defaultData(), 'reports');
    const reportPath = await reports.save(file || reports.target(folder, result.roots), text, result.roots, {
      replace: !file,
    });
    if (args.includes('--ai-json')) process.stdout.write(text);
    else
      console.log(
        JSON.stringify(
          args.includes('--json')
            ? result
            : {
                stats,
                hash,
                reportPath,
                nodes: nodes.length,
                edges: edges.length,
                refs: refs.length,
                issues: issues.length,
                warnings: issues.filter((i) => i.level === 'warning').slice(0, 10),
              },
          null,
          2,
        ),
      );
  } catch (e) {
    console.error(e.stack);
    process.exitCode = 1;
  }
})();
