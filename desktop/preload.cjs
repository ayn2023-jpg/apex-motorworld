const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gtGraphics', {
  resources: () => ipcRenderer.invoke('gt-resources'),
  read: () => ipcRenderer.invoke('gt-graphics'),
  save: value => ipcRenderer.invoke('gt-graphics',value),
});

contextBridge.exposeInMainWorld('apexUpdates', {
  check: () => ipcRenderer.invoke('apex-update-check'),
  install: () => ipcRenderer.invoke('apex-update-install'),
  restart: () => ipcRenderer.invoke('apex-update-restart'),
  pause: () => ipcRenderer.invoke('apex-update-pause'),
  onProgress: callback => {
    ipcRenderer.on('apex-update-progress', (_event, received, size, phase) => callback(received, size, phase));
  },
});
