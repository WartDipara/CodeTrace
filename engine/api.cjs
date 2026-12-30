'use strict';
const messages = require('./en.json');
// Library entry point. Loading it on the host must not load the TS compiler.
const { Worker } = require('node:worker_threads');
const reports = require('./report.cjs');

function run(paths, { preview = false, onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(require.resolve('./worker.cjs'), {
      workerData: { paths, preview },
      resourceLimits: { maxOldGenerationSizeMb: 2048 },
    });
    let done = false;
    function finish(error, value) {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve(value);
    }
    function cancel() {
      finish(signal.reason);
      void worker.terminate();
    }
    signal?.addEventListener('abort', cancel, { once: true });
    worker.once('error', finish);
    worker.once('exit', (code) => finish(new Error(messages.workerExited + ' ' + code)));
    worker.on('message', (data) => {
      if (done) return;
      if (data.error) return finish(new Error(data.error));
      if (data.progress) {
        try {
          onProgress(data.progress);
        } catch (error) {
          finish(error);
          void worker.terminate();
        }
        return;
      }
      finish(null, data);
    });
  });
}
module.exports = {
  run,
  reports,
  preview: (paths) => require('./workspace.cjs').preview(paths),
  workspace: (paths, progress) => require('./workspace.cjs').workspace(paths, progress),
};
