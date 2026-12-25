const { contextBridge, ipcRenderer, webUtils } = require('electron')
const calls = ['ready', 'choose', 'chooseSave', 'read', 'write', 'watch', 'dirty', 'title', 'close', 'ask', 'illustrator', 'reveal']
contextBridge.exposeInMainWorld('desk', {
  platform: process.platform,
  ...Object.fromEntries(calls.map(c => [c, (...a) => ipcRenderer.invoke(c, ...a)])),
  dropped: file => ipcRenderer.invoke('dropped', webUtils.getPathForFile(file)),
  on: (channel, fn) => { if (['menu', 'open', 'changed'].includes(channel)) ipcRenderer.on(channel, (_, ...a) => fn(...a)) },
})
