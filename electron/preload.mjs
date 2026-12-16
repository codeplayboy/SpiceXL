import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('SpiceXLDesktop', Object.freeze({
  platform: process.platform,
  version: process.versions.electron
}));
