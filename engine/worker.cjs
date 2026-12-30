'use strict';
const messages = require('./en.json');
const { parentPort, workerData } = require('node:worker_threads');
const { report, encode } = require('./report.cjs');
const { workspace, preview } = require('./workspace.cjs');
(async () => {
  try {
    if (workerData.preview) parentPort.postMessage({ preview: preview(workerData.paths) });
    else {
      const snapshot = await workspace(workerData.paths, (progress) => parentPort.postMessage({ progress }));
      parentPort.postMessage({ progress: messages.generatingReport });
      let reportText, reportError, reportSummary;
      try {
        const data = report(snapshot);
        reportSummary = data.summary;
        reportText = encode(data);
      } catch (error) {
        reportError = error.message;
      }
      parentPort.postMessage({ snapshot, reportText, reportError, reportSummary });
    }
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
})();
