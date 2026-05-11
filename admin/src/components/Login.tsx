import { useState, FormEvent } from "react";
import { api } from "../api";

interface Props { onLogin: (token: string) => void; }

export default function Login({ onLogin }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username || !password) { setError("Enter username and password."); return; }
    setLoading(true);
    setError("");
    try {
      const { token } = await api.login(username, password);
      onLogin(token);
    } catch (err) {
      setError((err as Error).message);
      setPassword("");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-title">ReplyDude</div>
        <div className="login-sub">Admin Panel</div>
        <div className="field">
          <label>Username</label>
          <input autoFocus value={username} onChange={e => setUsername(e.target.value)} placeholder="admin" />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" />
        </div>
        {error && <div className="error">{error}</div>}
        <button className="btn-primary" type="submit" disabled={loading}>
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
