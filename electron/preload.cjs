'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// No paths, arbitrary IPC channels, filesystem handles, or event objects leave this bridge.
contextBridge.exposeInMainWorld('whatsNextBackups', Object.freeze({
  status: () => ipcRenderer.invoke('backups:status'),
  configure: (enabled) => ipcRenderer.invoke('backups:configure', { enabled }),
  save: (data) => ipcRenderer.invoke('backups:save', data),
}));
