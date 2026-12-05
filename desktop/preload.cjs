const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pianoDesktop', {
  status: () => ipcRenderer.invoke('piano:status'),
  openScore: () => ipcRenderer.invoke('piano:open-score'),
  openMusic: () => ipcRenderer.invoke('piano:open-music'),
  analyseSong: (id, samples, tempo, meter) => ipcRenderer.invoke('piano:analyse-song', id, samples, tempo, meter),
  cancelSong: (id) => ipcRenderer.invoke('piano:cancel-song', id),
  onSongProgress: (callback) => ipcRenderer.on('piano:song-progress', (_event, progress) => callback(progress)),
  recent: () => ipcRenderer.invoke('piano:recent'),
  openRecent: (path) => ipcRenderer.invoke('piano:open-recent', path),
  recognize: (format, bytes) => ipcRenderer.invoke('piano:recognize', format, bytes),
  printScore: (pages) => ipcRenderer.invoke('piano:print-score', pages),
  encodeAudio: (kind, samples, rate) => ipcRenderer.invoke('piano:encode-audio', kind, samples, rate),
  saveFile: (kind, name, bytes, path) => ipcRenderer.invoke('piano:save-file', kind, name, bytes, path),
  copyDiagnostics: (text) => ipcRenderer.invoke('piano:copy-diagnostics', text),
  confirmClose: (title) => ipcRenderer.invoke('piano:confirm-close', title),
  theme: (choice) => ipcRenderer.invoke('piano:theme', choice),
  fullscreen: (enabled) => ipcRenderer.invoke('piano:fullscreen', enabled),
  onFullscreen: (callback) => ipcRenderer.on('piano:fullscreen-state', (_event, enabled) => callback(enabled)),
  onSystemTheme: (callback) => ipcRenderer.on('piano:system-theme', () => callback()),
});
