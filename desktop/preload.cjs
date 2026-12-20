const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apexUpdates', {
  check: () => ipcRenderer.invoke('apex-update-check'),
  install: () => ipcRenderer.invoke('apex-update-install'),
  onProgress: callback => {
    ipcRenderer.on('apex-update-progress', (_event, received, size) => callback(received, size));
  },
});
