import { useState, useEffect, useCallback } from "react";
import { api } from "./api";
import Setup from "./components/Setup";
import Login from "./components/Login";
import Users from "./components/Users";

type Screen = "loading" | "error" | "setup" | "login" | "app";

export default function App() {
  const [screen, setScreen] = useState<Screen>("loading");
  const [token, setToken] = useState(() => localStorage.getItem("admin_token") ?? "");
  const [connectError, setConnectError] = useState("");

  const checkSetup = useCallback(async (currentToken = token) => {
    setScreen("loading");
    setConnectError("");
    try {
      const { needsSetup } = await api.checkSetup();
      setScreen(needsSetup ? "setup" : currentToken ? "app" : "login");
    } catch (err) {
      setConnectError((err as Error).message || "Cannot reach backend");
      setScreen("error");
    }
  }, [token]);

  useEffect(() => { checkSetup(); }, []);

  const handleSetupComplete = () => checkSetup("");

  const handleLogin = (newToken: string) => {
    localStorage.setItem("admin_token", newToken);
    setToken(newToken);
    setScreen("app");
  };

  const handleLogout = () => {
    localStorage.removeItem("admin_token");
    setToken("");
    checkSetup("");
  };

  if (screen === "loading") {
    return (
      <div className="login-wrap">
        <div style={{ color: "var(--muted)", fontSize: 14 }}>Connecting to backend…</div>
      </div>
    );
  }

  if (screen === "error") {
    return (
      <div className="login-wrap">
        <div className="login-card" style={{ gap: 16 }}>
          <div className="login-title">Cannot connect</div>
          <div className="error">{connectError}</div>
          <p style={{ color: "var(--muted)", fontSize: 13, margin: 0 }}>
            Make sure the backend is running:<br />
            <code style={{ color: "var(--text)" }}>npm run server</code>
          </p>
          <button className="btn-primary" onClick={() => checkSetup()}>Retry</button>
        </div>
      </div>
    );
  }

  if (screen === "setup") return <Setup onComplete={handleSetupComplete} />;
  if (screen === "login") return <Login onLogin={handleLogin} />;
  return <Users token={token} onLogout={handleLogout} />;
}
