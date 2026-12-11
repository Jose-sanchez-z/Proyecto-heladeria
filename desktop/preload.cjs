const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('gelato', {
  selectBackupFolder: () => ipcRenderer.invoke('dialog:selectBackupFolder'),
})
