const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("xauto", {
  // Auth
  login: (username, password) => ipcRenderer.invoke("auth:login", { username, password }),
  logout: () => ipcRenderer.invoke("auth:logout"),
  getUser: () => ipcRenderer.invoke("auth:getUser"),
  saveCredentials: (username, password) => ipcRenderer.invoke("auth:saveCredentials", { username, password }),
  loadCredentials: () => ipcRenderer.invoke("auth:loadCredentials"),
  clearCredentials: () => ipcRenderer.invoke("auth:clearCredentials"),
  saveToken: (token, userId) => ipcRenderer.invoke("auth:saveToken", { token, userId }),
  loadToken: () => ipcRenderer.invoke("auth:loadToken"),
  loginWithToken: (token, userId) => ipcRenderer.invoke("auth:loginWithToken", { token, userId }),

  // Config
  listProfiles: (browser) => ipcRenderer.invoke("config:listProfiles", { browser }),
  loadLocalSettings: () => ipcRenderer.invoke("localSettings:load"),
  saveLocalSettings: (data) => ipcRenderer.invoke("localSettings:save", data),

  // Bot
  startBot: () => ipcRenderer.invoke("bot:start"),
  scheduleBot: (startAt) => ipcRenderer.invoke("bot:scheduleAt", { startAt }),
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
  onScheduled: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("bot:scheduled", handler);
    return () => ipcRenderer.removeListener("bot:scheduled", handler);
  },
  onAlert: (cb) => {
    const handler = (_evt, msg) => cb(msg);
    ipcRenderer.on("bot:alert", handler);
    return () => ipcRenderer.removeListener("bot:alert", handler);
  },
  onPlatformStatus: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("bot:platform-status", handler);
    return () => ipcRenderer.removeListener("bot:platform-status", handler);
  },
  onRateLimit: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("bot:ratelimit", handler);
    return () => ipcRenderer.removeListener("bot:ratelimit", handler);
  },
  onAutoStartAfterUpdate: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("bot:auto-start-after-update", handler);
    return () => ipcRenderer.removeListener("bot:auto-start-after-update", handler);
  },
  onLoginExpired: (cb) => {
    const handler = (_evt, msg) => cb(msg);
    ipcRenderer.on("bot:login-expired", handler);
    return () => ipcRenderer.removeListener("bot:login-expired", handler);
  },

  // Backend API proxy
  apiGet: (path) => ipcRenderer.invoke("api:get", { path }),
  apiPut: (path, body) => ipcRenderer.invoke("api:put", { path, body }),
  apiPost: (path, body) => ipcRenderer.invoke("api:post", { path, body }),
  publicPost: (path, body) => ipcRenderer.invoke("api:public-post", { path, body }),
  walletChallenge: () => ipcRenderer.invoke("auth:walletChallenge"),
  walletStatus: (sessionId) => ipcRenderer.invoke("auth:walletStatus", { sessionId }),
  getBackendUrl: () => ipcRenderer.invoke("get:backendUrl"),
  getLandingUrl: () => ipcRenderer.invoke("get:landingUrl"),
  openExternal: (url) => ipcRenderer.invoke("open:external", url),
  apiDelete: (path, body) => ipcRenderer.invoke("api:delete", { path, body }),

  // Backend URLs
  getBackendUrl: () => ipcRenderer.invoke("backend:url"),
  getBackendWsUrl: () => ipcRenderer.invoke("backend:wsUrl"),

  // Platform info
  getVersion: () => ipcRenderer.invoke("app:version"),
  getPlatform: () => ipcRenderer.invoke("app:platform"),
  getAvailableBrowsers: () => ipcRenderer.invoke("app:availableBrowsers"),

  // Account verification
  verifyAccounts: (accounts) => ipcRenderer.invoke("verify:accounts", accounts),

  // Engagement refetch
  refetchEngagement: (postId) => ipcRenderer.invoke("engagement:refetch", postId),

  // Backfill post authors
  backfillPostAuthors: () => ipcRenderer.invoke("backfill:post-authors"),

  // Check X follow + bell status
  checkXFollowBell: (handles) => ipcRenderer.invoke("check:x-follow-bell", handles),

  // Refresh follower counts
  refreshFollowers: (campaignId) => ipcRenderer.invoke("refresh:followers", campaignId),

  // Trending scrape
  scrapeTrending: () => ipcRenderer.invoke("trending:scrape-now"),

  // Notification monitor
  startNotificationMonitor: () => ipcRenderer.invoke("notification-monitor:start"),
  stopNotificationMonitor: () => ipcRenderer.invoke("notification-monitor:stop"),
  isNotificationMonitorRunning: () => ipcRenderer.invoke("notification-monitor:isRunning"),
  onNotificationMonitorStatus: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("notification-monitor:status", handler);
    return () => ipcRenderer.removeListener("notification-monitor:status", handler);
  },

  // Updates
  checkForUpdate: () => ipcRenderer.invoke("update:check"),
  downloadUpdate: () => ipcRenderer.invoke("update:download"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  installDebUpdate: () => ipcRenderer.invoke("update:install-deb"),
  onDebUpdateReady: (cb) => {
    const handler = () => cb();
    ipcRenderer.on("update:deb-ready", handler);
    return () => ipcRenderer.removeListener("update:deb-ready", handler);
  },
  onUpdateAvailable: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("update:available", handler);
    return () => ipcRenderer.removeListener("update:available", handler);
  },
  onUpdateProgress: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("update:progress", handler);
    return () => ipcRenderer.removeListener("update:progress", handler);
  },
  onUpdateWaiting: (cb) => {
    const handler = (_evt, data) => cb(_evt, data);
    ipcRenderer.on("update:waiting", handler);
    return () => ipcRenderer.removeListener("update:waiting", handler);
  },
  onUpdateDownloaded: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("update:downloaded", handler);
    return () => ipcRenderer.removeListener("update:downloaded", handler);
  },

  // Debug run
  runDebug: (params) => ipcRenderer.invoke("debug:run", params),
  onDebugLog: (cb) => {
    const handler = (_evt, data) => cb(data);
    ipcRenderer.on("debug:log", handler);
    return () => ipcRenderer.removeListener("debug:log", handler);
  },
});
