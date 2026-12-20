const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apexUpdates', {
  check: () => ipcRenderer.invoke('apex-update-check'),
  install: () => ipcRenderer.invoke('apex-update-install'),
  pause: () => ipcRenderer.invoke('apex-update-pause'),
  onProgress: callback => {
    ipcRenderer.on('apex-update-progress', (_event, received, size, phase) => callback(received, size, phase));
  },
});
