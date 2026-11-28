const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yuhenggeDesktop', {
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
});
