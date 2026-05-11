import { useState, useEffect, useCallback } from "react";
import { Connection, PublicKey, Transaction, TransactionInstruction, SystemProgram } from "@solana/web3.js";

const RPC_URL = import.meta.env.VITE_SOLANA_RPC || (import.meta.env.DEV ? "http://localhost:8899" : "https://mainnet.helius-rpc.com/?api-key=35676a79-dea1-4f73-92f8-13a8a43db988");
const PROGRAM_ID = new PublicKey("FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN");
const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const [CONFIG_PDA] = PublicKey.findProgramAddressSync([new TextEncoder().encode("config")], PROGRAM_ID);

// Anchor discriminators from IDL
const DISC = {
  setPaused:    new Uint8Array([91, 60, 125, 192, 176, 225, 166, 218]),
  setAdmin:     new Uint8Array([251, 163, 0, 52, 91, 194, 187, 92]),
  withdrawSol:  new Uint8Array([145, 131, 74, 136, 65, 137, 42, 38]),
  withdrawUsdt: new Uint8Array([117, 75, 94, 162, 178, 92, 19, 141]),
};

interface Props { token: string; onBack: () => void }

interface ConfigData {
  admin: string; treasury: string; usdtMint: string;
  totalPayments: number; totalUsdtReceived: number; paused: boolean;
}

const connection = new Connection(RPC_URL, "confirmed");

// ── Parse on-chain config ───────────────────────────────────────────────────
function parseConfig(data: Buffer | Uint8Array): ConfigData | null {
  if (data.length < 8 + 32 + 32 + 32 + 8 + 8 + 1 + 1) return null;
  let o = 8; // skip anchor discriminator
  const admin = new PublicKey(data.slice(o, o + 32)).toBase58(); o += 32;
  const treasury = new PublicKey(data.slice(o, o + 32)).toBase58(); o += 32;
  const usdtMint = new PublicKey(data.slice(o, o + 32)).toBase58(); o += 32;
  const dv = new DataView(data.buffer, data.byteOffset);
  const totalPayments = Number(dv.getBigUint64(o, true)); o += 8;
  const totalUsdtReceived = Number(dv.getBigUint64(o, true)); o += 8;
  const paused = data[o] !== 0;
  return { admin, treasury, usdtMint, totalPayments, totalUsdtReceived, paused };
}

function shortenAddr(a: string) { return a.length <= 12 ? a : a.slice(0, 6) + "..." + a.slice(-4); }

// ── Phantom provider ────────────────────────────────────────────────────────
function getPhantom() {
  const w = window as any;
  return (w.phantom?.solana ?? w.solana) as any | null;
}

// ═════════════════════════════════════════════════════════════════════════════
export default function ContractPage({ onBack }: Props) {
  const [connected, setConnected] = useState(false);
  const [walletPubkey, setWalletPubkey] = useState<PublicKey | null>(null);
  const [config, setConfig] = useState<ConfigData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [actionLoading, setActionLoading] = useState("");
  const [modal, setModal] = useState<{ type: string; title: string } | null>(null);
  const [modalInput, setModalInput] = useState("");
  const [treasuryUsdtBalance, setTreasuryUsdtBalance] = useState<number | null>(null);
  const [walletSolBalance, setWalletSolBalance] = useState<number | null>(null);
  const [walletUsdtBalance, setWalletUsdtBalance] = useState<number | null>(null);
  const walletAddress = walletPubkey?.toBase58() ?? "";

  // ── Load config from chain ──
  const loadConfig = useCallback(async () => {
    setError(""); setLoading(true);
    try {
      const info = await connection.getAccountInfo(CONFIG_PDA);
      if (!info) { setError("Contract not initialized"); setLoading(false); return; }
      const parsed = parseConfig(info.data);
      if (!parsed) { setError("Failed to parse config"); return; }
      setConfig(parsed);

      // Fetch treasury USDT balance
      try {
        const usdtMint = new PublicKey(parsed.usdtMint);
        const treasuryAccounts = await connection.getTokenAccountsByOwner(CONFIG_PDA, { mint: usdtMint });
        if (treasuryAccounts.value.length) {
          const raw = treasuryAccounts.value[0].account.data;
          // SPL token account: amount is at offset 64, u64 LE
          const dv = new DataView(raw.buffer, raw.byteOffset);
          setTreasuryUsdtBalance(Number(dv.getBigUint64(64, true)) / 1e6);
        } else {
          setTreasuryUsdtBalance(0);
        }
      } catch { setTreasuryUsdtBalance(null); }
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadConfig(); }, [loadConfig]);

  // Only auto-connect if user hasn't previously disconnected on this site
  useEffect(() => {
    const dismissed = sessionStorage.getItem("wallet-disconnected");
    if (dismissed) return;
    const p = getPhantom();
    if (p?.isConnected && p?.publicKey) {
      setWalletPubkey(new PublicKey(p.publicKey.toBase58()));
      setConnected(true);
    }
  }, []);

  useEffect(() => {
    setIsAdmin(!!(config && walletAddress && walletAddress === config.admin));
  }, [config, walletAddress]);

  // Fetch wallet balances when connected
  useEffect(() => {
    if (!walletPubkey || !config) { setWalletSolBalance(null); setWalletUsdtBalance(null); return; }
    (async () => {
      try {
        const sol = await connection.getBalance(walletPubkey);
        setWalletSolBalance(sol / 1e9);
      } catch { setWalletSolBalance(null); }
      try {
        const usdtMint = new PublicKey(config.usdtMint);
        const accounts = await connection.getTokenAccountsByOwner(walletPubkey, { mint: usdtMint });
        if (accounts.value.length) {
          const raw = accounts.value[0].account.data;
          const dv = new DataView(raw.buffer, raw.byteOffset);
          setWalletUsdtBalance(Number(dv.getBigUint64(64, true)) / 1e6);
        } else {
          setWalletUsdtBalance(0);
        }
      } catch { setWalletUsdtBalance(null); }
    })();
  }, [walletPubkey, config]);

  async function connectWallet() {
    const p = getPhantom();
    if (!p) { setError("Phantom not found. Install from phantom.app"); return; }
    try {
      sessionStorage.removeItem("wallet-disconnected");
      // Disconnect first to clear any cached session, forcing Phantom to show the popup
      try { await p.disconnect(); } catch {}
      const res = await p.connect();
      setWalletPubkey(new PublicKey(res.publicKey.toBase58()));
      setConnected(true);
    } catch (e) { setError((e as Error).message); }
  }

  async function disconnectWallet() {
    sessionStorage.setItem("wallet-disconnected", "1");
    setConnected(false);
    setWalletPubkey(null);
    setIsAdmin(false);
    setWalletSolBalance(null);
    setWalletUsdtBalance(null);
    const p = getPhantom();
    if (p) try { await p.disconnect(); } catch {}
  }

  // ── Build, sign via Phantom, send ──
  async function sendInstruction(ix: TransactionInstruction): Promise<string> {
    const p = getPhantom();
    if (!p || !walletPubkey) throw new Error("Wallet not connected");
    setError(""); setSuccess("");

    const tx = new Transaction().add(ix);
    tx.feePayer = walletPubkey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;

    const signed = await p.signTransaction(tx);
    const sig = await connection.sendRawTransaction(signed.serialize());
    await connection.confirmTransaction(sig, "confirmed");
    return sig;
  }

  // ── Admin actions ─────────────────────────────────────────────────────────

  async function handlePauseToggle() {
    if (!config || !walletPubkey) return;
    setActionLoading("pause");
    try {
      const data = new Uint8Array([...DISC.setPaused, config.paused ? 0 : 1]);
      const ix = new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: true },
          { pubkey: walletPubkey, isSigner: true, isWritable: false },
        ],
        data: Buffer.from(data),
      });
      const sig = await sendInstruction(ix);
      setSuccess(`${config.paused ? "Unpaused" : "Paused"} — tx: ${shortenAddr(sig)}`);
      setTimeout(refreshAll, 2000);
    } catch (e) { setError((e as Error).message); }
    finally { setActionLoading(""); }
  }

  async function handleWithdrawSol(amountSol: number) {
    if (!walletPubkey) return;
    setActionLoading("withdrawSol");
    try {
      const amountBytes = new Uint8Array(8);
      new DataView(amountBytes.buffer).setBigUint64(0, BigInt(Math.round(amountSol * 1e9)), true);
      const data = new Uint8Array([...DISC.withdrawSol, ...amountBytes]);
      const ix = new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: true },
          { pubkey: walletPubkey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(data),
      });
      const sig = await sendInstruction(ix);
      setSuccess(`Withdrew ${amountSol} SOL — tx: ${shortenAddr(sig)}`);
      setTimeout(refreshAll, 2000);
    } catch (e) { setError((e as Error).message); }
    finally { setActionLoading(""); setModal(null); }
  }

  async function handleWithdrawUsdt(amountUsdt: number) {
    if (!config || !walletPubkey) return;
    setActionLoading("withdrawUsdt");
    try {
      const amountBytes = new Uint8Array(8);
      new DataView(amountBytes.buffer).setBigUint64(0, BigInt(Math.round(amountUsdt * 1e6)), true);
      const data = new Uint8Array([...DISC.withdrawUsdt, ...amountBytes]);

      const usdtMint = new PublicKey(config.usdtMint);

      // Find treasury USDT account (owned by config PDA)
      const treasuryAccounts = await connection.getTokenAccountsByOwner(CONFIG_PDA, { mint: usdtMint });
      if (!treasuryAccounts.value.length) throw new Error("Treasury USDT account not found");
      const treasuryUsdt = treasuryAccounts.value[0].pubkey;

      // Find admin's USDT account
      const adminAccounts = await connection.getTokenAccountsByOwner(walletPubkey, { mint: usdtMint });
      if (!adminAccounts.value.length) throw new Error("You don't have a USDT token account");
      const adminUsdt = adminAccounts.value[0].pubkey;

      const ix = new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: false },
          { pubkey: walletPubkey, isSigner: true, isWritable: true },
          { pubkey: treasuryUsdt, isSigner: false, isWritable: true },
          { pubkey: adminUsdt, isSigner: false, isWritable: true },
          { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data: Buffer.from(data),
      });
      const sig = await sendInstruction(ix);
      setSuccess(`Withdrew $${amountUsdt} USDT — tx: ${shortenAddr(sig)}`);
      setTimeout(refreshAll, 2000);
    } catch (e) { setError((e as Error).message); }
    finally { setActionLoading(""); setModal(null); }
  }

  async function handleSetAdmin(newAdminStr: string) {
    if (!walletPubkey) return;
    setActionLoading("setAdmin");
    try {
      const newAdmin = new PublicKey(newAdminStr);
      const data = new Uint8Array([...DISC.setAdmin, ...newAdmin.toBytes()]);
      const ix = new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: true },
          { pubkey: walletPubkey, isSigner: true, isWritable: false },
        ],
        data: Buffer.from(data),
      });
      const sig = await sendInstruction(ix);
      setSuccess(`Admin transferred to ${shortenAddr(newAdminStr)} — tx: ${shortenAddr(sig)}`);
      setTimeout(refreshAll, 2000);
    } catch (e) { setError((e as Error).message); }
    finally { setActionLoading(""); setModal(null); }
  }

  // Refresh everything (config + balances)
  async function refreshAll() {
    await loadConfig();
    // Wallet balances re-fetch via the useEffect on [walletPubkey, config]
    // Force it by toggling a dummy — or just re-set walletPubkey
    if (walletPubkey) setWalletPubkey(new PublicKey(walletPubkey.toBase58()));
  }

  const usdtFormatted = config ? (config.totalUsdtReceived / 1e6).toFixed(2) : "0";

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <button className="btn-ghost btn-icon" onClick={onBack} title="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
        </div>
        <div className="page-title">Payment Contract</div>
        <div className="header-actions">
          <button className="btn-ghost btn-icon" onClick={loadConfig} title="Refresh">
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21.5 2v6h-6" /><path d="M2.5 22v-6h6" /><path d="M3.34 14A9 9 0 0 0 20.66 10" /><path d="M20.66 10A9 9 0 0 0 3.34 14" /></svg>
          </button>
        </div>
      </header>

      <main className="page-main">
        {error && <div className="error banner" style={{ marginBottom: 16 }}>{error} <button style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", marginLeft: 8 }} onClick={() => setError("")}>x</button></div>}
        {success && <div style={{ background: "rgba(74,222,128,.1)", border: "1px solid rgba(74,222,128,.3)", borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13, color: "var(--green)" }}>{success} <button style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", marginLeft: 8 }} onClick={() => setSuccess("")}>x</button></div>}

        {/* Wallet */}
        <div className="detail-card" style={{ marginBottom: 16 }}>
          <div className="detail-card-header"><span>Wallet</span></div>
          <div className="detail-card-body">
            {!connected ? (
              <button className="btn-primary" onClick={connectWallet}>Connect Phantom</button>
            ) : (
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                  <div>
                    <span style={{ fontFamily: "monospace", fontSize: 13 }}>{walletAddress}</span>
                    {isAdmin && <span className="badge badge-green" style={{ marginLeft: 8 }}>Admin</span>}
                    {!isAdmin && config && <span className="badge badge-red" style={{ marginLeft: 8 }}>Not Admin</span>}
                  </div>
                  <button className="btn-ghost" style={{ fontSize: 12 }} onClick={disconnectWallet}>Disconnect</button>
                </div>
                <div style={{ display: "flex", gap: 16 }}>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    SOL: <span style={{ color: "var(--text)", fontWeight: 600 }}>{walletSolBalance !== null ? walletSolBalance.toFixed(4) : "—"}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    USDT: <span style={{ color: "var(--text)", fontWeight: 600 }}>${walletUsdtBalance !== null ? walletUsdtBalance.toFixed(2) : "—"}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--muted)" }}>Loading contract...</div>
        ) : config ? (
          <>
            {/* Stats */}
            <div className="detail-card" style={{ marginBottom: 16 }}>
              <div className="detail-card-header"><span>Contract Status</span></div>
              <div className="detail-card-body">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 16 }}>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>Total Payments</div>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>{config.totalPayments.toLocaleString()}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>Total USDT Received</div>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>${usdtFormatted}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>Treasury Balance</div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: "var(--green)" }}>
                      {treasuryUsdtBalance !== null ? `$${treasuryUsdtBalance.toFixed(2)}` : "—"}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>Status</div>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>
                      {config.paused ? <span style={{ color: "var(--red)" }}>Paused</span> : <span style={{ color: "var(--green)" }}>Active</span>}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Addresses */}
            <div className="detail-card" style={{ marginBottom: 16 }}>
              <div className="detail-card-header"><span>Addresses</span></div>
              <div className="detail-card-body">
                <table style={{ width: "100%", fontSize: 13 }}>
                  <tbody>
                    {([
                      ["Program", PROGRAM_ID.toBase58()],
                      ["Config PDA", CONFIG_PDA.toBase58()],
                      ["Admin", config.admin],
                      ["Treasury", config.treasury],
                      ["USDT Mint", config.usdtMint],
                    ] as const).map(([label, val]) => (
                      <tr key={label}>
                        <td style={{ color: "var(--muted)", padding: "6px 0", width: 120 }}>{label}</td>
                        <td style={{ fontFamily: "monospace", padding: "6px 0", fontSize: 12 }}>{val}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Admin Actions */}
            {isAdmin && (
              <div className="detail-card">
                <div className="detail-card-header"><span>Admin Actions</span></div>
                <div className="detail-card-body">
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <ActionCard label={config.paused ? "Unpause Payments" : "Pause Payments"} desc={config.paused ? "Resume accepting payments" : "Temporarily stop all payments"} btnClass={config.paused ? "btn-primary" : "btn-danger"} loading={actionLoading === "pause"} onClick={handlePauseToggle} />
                    <ActionCard label="Withdraw USDT" desc="Transfer USDT from treasury to your wallet" btnClass="btn-primary" loading={actionLoading === "withdrawUsdt"} onClick={() => { setModalInput(""); setModal({ type: "withdrawUsdt", title: "Withdraw USDT" }); }} />
                    <ActionCard label="Withdraw SOL" desc="Withdraw leftover SOL from config PDA" btnClass="btn-primary" loading={actionLoading === "withdrawSol"} onClick={() => { setModalInput(""); setModal({ type: "withdrawSol", title: "Withdraw SOL" }); }} />
                    <ActionCard label="Transfer Admin" desc="Transfer admin role to a new wallet" btnClass="btn-danger" loading={actionLoading === "setAdmin"} onClick={() => { setModalInput(""); setModal({ type: "setAdmin", title: "Transfer Admin" }); }} />
                  </div>
                </div>
              </div>
            )}

            {connected && !isAdmin && (
              <div className="detail-card">
                <div className="detail-card-body" style={{ textAlign: "center", padding: 32, color: "var(--muted)" }}>
                  <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>Not Admin</div>
                  <p style={{ fontSize: 13 }}>Admin wallet: <span style={{ fontFamily: "monospace" }}>{shortenAddr(config.admin)}</span></p>
                </div>
              </div>
            )}
          </>
        ) : null}
      </main>

      {/* Modal */}
      {modal && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) setModal(null); }}>
          <div className="modal modal-sm">
            <div className="modal-header"><h2>{modal.title}</h2></div>
            <div style={{ padding: "0 24px 24px" }}>
              {modal.type === "withdrawUsdt" && (
                <>
                  <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 6 }}>Amount (USDT)</label>
                  <input type="number" min="0" step="0.01" value={modalInput} onChange={e => setModalInput(e.target.value)} style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 14 }} placeholder="e.g. 100" autoFocus />
                </>
              )}
              {modal.type === "withdrawSol" && (
                <>
                  <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 6 }}>Amount (SOL)</label>
                  <input type="number" min="0" step="0.001" value={modalInput} onChange={e => setModalInput(e.target.value)} style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 14 }} placeholder="e.g. 1.5" autoFocus />
                </>
              )}
              {modal.type === "setAdmin" && (
                <>
                  <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 6 }}>New Admin Public Key</label>
                  <input type="text" value={modalInput} onChange={e => setModalInput(e.target.value)} style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: 13, fontFamily: "monospace" }} placeholder="Base58 public key" autoFocus />
                  <p style={{ fontSize: 11, color: "var(--red)", marginTop: 8 }}>This is irreversible. You will lose admin access.</p>
                </>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setModal(null)}>Cancel</button>
              <button className={modal.type === "setAdmin" ? "btn-danger" : "btn-primary"} disabled={!modalInput || !!actionLoading} onClick={() => {
                const val = modalInput.trim();
                if (!val) return;
                if (modal.type === "withdrawUsdt") handleWithdrawUsdt(parseFloat(val));
                else if (modal.type === "withdrawSol") handleWithdrawSol(parseFloat(val));
                else if (modal.type === "setAdmin") handleSetAdmin(val);
              }}>
                {actionLoading ? "Signing..." : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ActionCard({ label, desc, btnClass, loading, onClick }: { label: string; desc: string; btnClass: string; loading: boolean; onClick: () => void }) {
  return (
    <div style={{ padding: 16, border: "1px solid var(--border)", borderRadius: 10, background: "var(--bg)" }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 12 }}>{desc}</div>
      <button className={btnClass} style={{ width: "100%", fontSize: 12 }} onClick={onClick} disabled={loading}>{loading ? "Signing..." : label}</button>
    </div>
  );
}
