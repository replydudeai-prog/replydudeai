import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("xauto", {
  getPaths: () => ipcRenderer.invoke("config:getPaths"),
  loadConfig: (configPath) => ipcRenderer.invoke("config:load", { configPath }),
  saveConfig: (configPath, data) => ipcRenderer.invoke("config:save", { configPath, data }),
  chooseConfigFile: () => ipcRenderer.invoke("config:chooseFile"),
  startBot: (configPath, statePath) => ipcRenderer.invoke("bot:start", { configPath, statePath }),
  stopBot: () => ipcRenderer.invoke("bot:stop"),
  isRunning: () => ipcRenderer.invoke("bot:isRunning"),
  refreshMasterProfile: () => ipcRenderer.invoke("bot:refresh-master-profile"),
  onLog: (cb) => {
    const handler = (_evt, msg) => cb(msg);
    ipcRenderer.on("bot:log", handler);
    return () => ipcRenderer.removeListener("bot:log", handler);
  },
  onStatus: (cb) => {
    const handler = (_evt, status) => cb(status);
    ipcRenderer.on("bot:status", handler);
    return () => ipcRenderer.removeListener("bot:status", handler);
  },
  onLoginExpired: (cb) => {
    const handler = (_evt, msg) => cb(msg);
    ipcRenderer.on("bot:login-expired", handler);
    return () => ipcRenderer.removeListener("bot:login-expired", handler);
  },
});

