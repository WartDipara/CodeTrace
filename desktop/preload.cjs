const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('studio', {
  platform: process.platform,
  run: (cmd, arg) => ipcRenderer.invoke('action', cmd, arg),
  listen: (fn) => {
    const listener = (_event, type, data) => fn(type, data);
    ipcRenderer.on('studio', listener);
    return () => ipcRenderer.removeListener('studio', listener);
  },
});
