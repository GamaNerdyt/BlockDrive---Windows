const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("blockdrive", {
  getGames: () => ipcRenderer.invoke("get-games"),
  getManagedGames: () => ipcRenderer.invoke("get-managed-games"),
  removeManagedGame: gamePath => ipcRenderer.invoke("remove-managed-game", gamePath),
  prepareGame: options => ipcRenderer.invoke("prepare-game", options),
  getFileRoots: () => ipcRenderer.invoke("files-get-roots"),
  listFiles: (targetPath, mode) => ipcRenderer.invoke("files-list-directory", targetPath, mode),
  refreshGames: () => ipcRenderer.invoke("refresh-games"),
  launchGame: (gamePath) => ipcRenderer.invoke("launch-game", gamePath),
  toggleFullscreen: () => ipcRenderer.invoke("toggle-launcher-fullscreen"),
  getFullscreen: () => ipcRenderer.invoke("get-launcher-fullscreen"),
  quit: () => ipcRenderer.invoke("quit-app"),
  restartSystem: () => ipcRenderer.invoke("restart-system"),
  shutdownSystem: () => ipcRenderer.invoke("shutdown-system"),
  getAutostart: () => ipcRenderer.invoke("get-autostart"),
  setAutostart: enabled => ipcRenderer.invoke("set-autostart", enabled),
  getExitHotkey: () => ipcRenderer.invoke("get-exit-hotkey"),
  setExitHotkey: hotkey => ipcRenderer.invoke("set-exit-hotkey", hotkey),
  getGameFps: () => ipcRenderer.invoke("get-game-fps"),
  setGameFps: fps => ipcRenderer.invoke("set-game-fps", fps),
  getThermalControl: () => ipcRenderer.invoke("get-thermal-control"),
  setThermalControl: enabled => ipcRenderer.invoke("set-thermal-control", enabled),
  getThermalStatus: () => ipcRenderer.invoke("get-thermal-status"),
  onThermalStatus: callback => ipcRenderer.on("thermal-status", (_event, status) => callback(status)),
  onGameClosed: (callback) => {
    ipcRenderer.on("game-closed", callback);
  },
  onGamepadResume: (callback) => {
    ipcRenderer.on("gamepad-resume", callback);
  }
});
