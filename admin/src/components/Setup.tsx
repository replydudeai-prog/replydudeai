import { useState, FormEvent } from "react";
import { api } from "../api";

interface Props { onComplete: () => void; }

export default function Setup({ onComplete }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!username) { setError("Username is required."); return; }
    if (password.length < 8) { setError("Password must be at least 8 characters."); return; }
    if (password !== confirm) { setError("Passwords do not match."); return; }
    setLoading(true);
    try {
      await api.setup(username, password);
      onComplete();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-title">ReplyDude</div>
        <div className="login-sub">First-run setup — create your super admin account</div>
        <div className="setup-notice">
          No admin account exists yet. This form is only available once.
        </div>
        <div className="field">
          <label>Username</label>
          <input autoFocus value={username} onChange={e => setUsername(e.target.value)} placeholder="admin" />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="min 8 characters" />
        </div>
        <div className="field">
          <label>Confirm password</label>
          <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="repeat password" />
        </div>
        {error && <div className="error">{error}</div>}
        <button className="btn-primary" type="submit" disabled={loading}>
          {loading ? "Creating…" : "Create super admin"}
        </button>
      </form>
    </div>
  );
}
