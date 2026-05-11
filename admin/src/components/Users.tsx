import { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import { api, UserRow } from "../api";
import UserDetailPage from "./UserDetailPage";
import UserEditPage from "./UserEditPage";
import FlowConfigPage from "./FlowConfigPage";
import LogsPage from "./LogsPage";
import StatsPage from "./StatsPage";
import PricingPage from "./PricingPage";
import TemplatesPage from "./TemplatesPage";
import PersonasPage from "./PersonasPage";
import CampaignsPage from "./CampaignsPage";
const ContractPage = lazy(() => import("./ContractPage"));
interface Props { token: string; onLogout: () => void; }

type View =
  | { name: "list" }
  | { name: "detail"; user: UserRow }
  | { name: "edit"; user: UserRow }
  | { name: "flow"; user: UserRow }
  | { name: "logs"; user: UserRow }
  | { name: "stats"; user: UserRow }
  | { name: "personas"; user: UserRow }
  | { name: "campaigns"; user: UserRow }
  | { name: "create" }
  | { name: "pricing" }
  | { name: "templates" }
  | { name: "contract" };

function Countdown({ until }: { until: string }) {
  const [remaining, setRemaining] = useState("");
  const ref = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    const update = () => {
      const diff = new Date(until).getTime() - Date.now();
      if (diff <= 0) { setRemaining("now"); return; }
      const m = Math.floor(diff / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setRemaining(`${m}m ${s}s`);
    };
    update();
    ref.current = setInterval(update, 1000);
    return () => { if (ref.current) clearInterval(ref.current); };
  }, [until]);
  return <span style={{ fontSize: 11, color: "var(--muted)" }}>{remaining}</span>;
}

export default function Users({ token, onLogout }: Props) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [errorCounts, setErrorCounts] = useState<Record<string, number>>({});
  const [view, setView] = useState<View>({ name: "list" });
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const [data, counts] = await Promise.all([
        api.listUsers(token),
        api.listErrorCounts(token).catch(() => ({ counts: {} })),
      ]);
      setUsers(data);
      setErrorCounts(counts.counts);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes("403") || msg.includes("Forbidden") || msg.includes("401")) {
        onLogout();
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [token, onLogout]);

  useEffect(() => { load(); }, [load]);

  // Real-time sync: reload user list whenever any config changes
  useEffect(() => {
    const base = import.meta.env.VITE_BACKEND_URL ?? window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + "/ws";
    let ws: WebSocket;
    let dead = false;
    const connect = () => {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.event === "config-updated") load();
          if (msg.event === "activity-log" && msg.data?.context === "server-bot") load();
        } catch { /* ignore */ }
      };
      // Users.tsx shows all users so no userId filter needed — but don't register a userId
      ws.onclose = () => { if (!dead) setTimeout(connect, 3000); };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { dead = true; ws?.close(); };
  }, [load]);


  const handleCreate = async (data: Parameters<typeof api.createUser>[1]) => {
    await api.createUser(token, data as Parameters<typeof api.createUser>[1]);
    await load();
    setView({ name: "list" });
  };

  const handleUpdate = async (id: string, data: Parameters<typeof api.updateUser>[2]) => {
    await api.updateUser(token, id, data as Parameters<typeof api.updateUser>[2]);
    const updated = await api.listUsers(token);
    setUsers(updated);
    const refreshed = updated.find(u => u._id === id);
    if (refreshed) {
      setView({ name: "detail", user: refreshed });
    } else {
      setView({ name: "list" });
    }
  };

  const handleRename = async (id: string, newUsername: string) => {
    const result = await api.renameUser(token, id, newUsername);
    const updated = await api.listUsers(token);
    setUsers(updated);
    const refreshed = updated.find(u => u._id === result.newId);
    setView({ name: "detail", user: refreshed ?? updated[0] ?? (view as unknown as UserRow) });
  };

  const handleDelete = async (id: string) => {
    await api.deleteUser(token, id);
    setDeleteConfirm(null);
    setView({ name: "list" });
    await load();
  };

  const expiry = (expiresAt: string | null) => {
    if (!expiresAt) return <span className="badge badge-dim">never</span>;
    const d = new Date(expiresAt);
    const expired = d < new Date();
    return (
      <span className={`badge ${expired ? "badge-red" : "badge-yellow"}`} title={d.toLocaleString()}>
        {expired ? "expired " : ""}{d.toLocaleDateString()}
      </span>
    );
  };

  // Sub-pages
  if (view.name === "create") {
    return (
      <UserEditPage
        mode="create"
        token={token}
        onSubmit={d => handleCreate(d as Parameters<typeof api.createUser>[1])}
        onBack={() => setView({ name: "list" })}
      />
    );
  }

  if (view.name === "edit") {
    return (
      <UserEditPage
        mode="edit"
        token={token}
        user={view.user}
        onSubmit={d => handleUpdate(view.user._id, d as Parameters<typeof api.updateUser>[2])}
        onBack={() => setView({ name: "detail", user: view.user })}
      />
    );
  }

  if (view.name === "logs") {
    return (
      <LogsPage
        token={token}
        user={view.user}
        onBack={() => setView({ name: "detail", user: view.user })}
      />
    );
  }

  if (view.name === "stats") {
    return (
      <StatsPage
        token={token}
        user={view.user}
        onBack={() => setView({ name: "detail", user: view.user })}
      />
    );
  }

  if (view.name === "pricing") {
    return <PricingPage token={token} onBack={() => setView({ name: "list" })} />;
  }

  if (view.name === "templates") {
    return <TemplatesPage token={token} onBack={() => setView({ name: "list" })} />;
  }

  if (view.name === "contract") {
    return <Suspense fallback={<div style={{ textAlign: "center", padding: 40, color: "var(--muted)" }}>Loading...</div>}><ContractPage token={token} onBack={() => setView({ name: "list" })} /></Suspense>;
  }

  if (view.name === "personas") {
    return <PersonasPage token={token} user={view.user} onBack={() => setView({ name: "detail", user: view.user })} />;
  }

  if (view.name === "campaigns") {
    return <CampaignsPage token={token} user={view.user} onBack={() => setView({ name: "detail", user: view.user })} />;
  }

  if (view.name === "flow") {
    return (
      <FlowConfigPage
        user={view.user}
        onSave={async (flowSettings) => {
          await api.updateUser(token, view.user._id, { flowSettings });
          const updated = await api.listUsers(token);
          setUsers(updated);
          const refreshed = updated.find(u => u._id === view.user._id);
          setView({ name: "detail", user: refreshed ?? view.user });
        }}
        onBack={() => setView({ name: "detail", user: view.user })}
      />
    );
  }

  if (view.name === "detail") {
    return (
      <>
        <UserDetailPage
          user={view.user}
          errorCount={errorCounts[view.user._id] ?? 0}
          token={token}
          onEdit={() => setView({ name: "edit", user: view.user })}
          onConfigureFlow={() => setView({ name: "flow", user: view.user })}
          onViewLogs={() => setView({ name: "logs", user: view.user })}
          onViewStats={() => setView({ name: "stats", user: view.user })}
          onViewPersonas={() => setView({ name: "personas", user: view.user })}
          onViewCampaigns={() => setView({ name: "campaigns", user: view.user })}
          onDelete={() => setDeleteConfirm(view.user._id)}
          onBack={() => setView({ name: "list" })}
          onErrorsViewed={async () => {
            setErrorCounts(prev => ({ ...prev, [view.user._id]: 0 }));
            await api.markErrorsSeen(token, view.user._id).catch(() => {});
          }}
          onErrorsCleared={() => setErrorCounts(prev => ({ ...prev, [view.user._id]: 0 }))}
          onRename={(name) => handleRename(view.user._id, name)}
          onToggleDebug={async (enabled) => {
            await api.updateUser(token, view.user._id, { debugEnabled: enabled });
            setUsers(prev => prev.map(u => u._id === view.user._id ? { ...u, debugEnabled: enabled } : u));
          }}
        />
        {deleteConfirm && (
          <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setDeleteConfirm(null)}>
            <div className="modal modal-sm">
              <div className="modal-header">
                <h2>Delete @{deleteConfirm}?</h2>
              </div>
              <p style={{ color: "var(--muted)", margin: "0 0 24px" }}>
                This will permanently delete the user and all their data.
              </p>
              <div className="modal-footer">
                <button className="btn-ghost" onClick={() => setDeleteConfirm(null)}>Cancel</button>
                <button className="btn-danger" onClick={() => handleDelete(deleteConfirm)}>Delete</button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // List view
  return (
    <div className="page">
      <header className="page-header">
        <div>
          <div className="page-title">ReplyDude</div>
          <div className="page-sub">Admin Panel</div>
        </div>
        <div className="header-actions">
          <button className="btn-ghost" onClick={() => setView({ name: "contract" })}>Contract</button>
          <button className="btn-ghost" onClick={() => setView({ name: "templates" })}>Templates</button>
          <button className="btn-ghost" onClick={() => setView({ name: "pricing" })}>Model Pricing</button>
          <button className="btn-primary" onClick={() => setView({ name: "create" })}>+ New user</button>
          <button className="btn-ghost" onClick={onLogout}>Log out</button>
        </div>
      </header>

      <main className="page-main">
        {error && <div className="error banner">{error}</div>}

        <div className="stats-row">
          <div className="stat"><div className="stat-val">{users.length}</div><div className="stat-label">Total users</div></div>
          <div className="stat"><div className="stat-val">{users.filter(u => u.isAdmin).length}</div><div className="stat-label">Admins</div></div>
          <div className="stat"><div className="stat-val">{users.filter(u => u.hasAiKey).length}</div><div className="stat-label">AI key set</div></div>
        </div>

        <div className="card">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : users.length === 0 ? (
            <div className="empty">No users yet. Create one.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Provider</th>
                  <th>Created</th>
                  <th>Expires</th>
                  <th>Errors</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => {
                  const errs = errorCounts[u._id] ?? 0;
                  return (
                    <tr
                      key={u._id}
                      className="row-clickable"
                      onClick={() => setView({ name: "detail", user: u })}
                    >
                      <td className="mono">
                        {u.serverBotStatus === "running" && (
                          <span style={{ position: "relative", display: "inline-block", width: 10, height: 10, marginRight: 8, verticalAlign: "middle" }}>
                            <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "#22c55e", animation: "ping 1.2s ease-in-out infinite", opacity: 0.6 }} />
                            <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "#22c55e" }} />
                          </span>
                        )}
                        {u.serverBotStatus === "scheduled" && (
                          <>
                            <span style={{ position: "relative", display: "inline-block", width: 10, height: 10, marginRight: 6, verticalAlign: "middle" }}>
                              <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "#f59e0b", animation: "glow 2s ease-in-out infinite", opacity: 0.4 }} />
                              <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: "#f59e0b" }} />
                            </span>
                            {u.serverBotNextRunAt && <Countdown until={u.serverBotNextRunAt} />}
                            <span style={{ marginRight: 6 }} />
                          </>
                        )}
                        @{u._id}
                        {u.loginExpiredPlatforms?.includes("x") && (
                          <span title="X login expired" style={{ marginLeft: 7, fontSize: 11, background: "#ef4444", color: "#fff", borderRadius: 4, padding: "1px 5px", verticalAlign: "middle" }}>𝕏</span>
                        )}
                        {u.loginExpiredPlatforms?.includes("instagram") && (
                          <span title="Instagram login expired" style={{ marginLeft: 4, fontSize: 11, background: "#ef4444", color: "#fff", borderRadius: 4, padding: "1px 5px", verticalAlign: "middle" }}>IG</span>
                        )}
                      </td>
                      <td>{u.isAdmin
                        ? <span className="badge badge-purple">admin</span>
                        : <span className="badge badge-dim">user</span>}
                      </td>
                      <td><span className="badge badge-dim">{u.aiProvider ?? "anthropic"}</span></td>
                      <td className="muted">{new Date(u.createdAt).toLocaleDateString()}</td>
                      <td>{expiry(u.expiresAt)}</td>
                      <td>
                        {errs > 0
                          ? <span className="badge badge-red">{errs > 99 ? "99+" : errs} error{errs !== 1 ? "s" : ""}</span>
                          : <span className="badge badge-dim">—</span>}
                      </td>
                      <td onClick={e => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                        {u.debugEnabled && (
                          <span className="badge badge-dim" style={{ fontSize: 11, marginRight: 6 }}>debug</span>
                        )}
                        {u.runOnServer && u.hasCookies && u.serverBotStatus !== "running" && u.serverBotStatus !== "scheduled" && (
                          <button
                            className="btn-ghost"
                            style={{ fontSize: 12, padding: "2px 10px" }}
                            onClick={async () => {
                              try { await api.startBot(token, u._id); await load(); }
                              catch (e) { alert((e as Error).message); }
                            }}
                          >▶ Start</button>
                        )}
                        {u.runOnServer && (u.serverBotStatus === "running" || u.serverBotStatus === "scheduled") && (
                          <button
                            className="btn-danger"
                            style={{ fontSize: 12, padding: "2px 10px" }}
                            onClick={async () => {
                              try { await api.stopBot(token, u._id); await load(); }
                              catch (e) { alert((e as Error).message); }
                            }}
                          >■ Stop</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  );
}
