import { useState, useEffect } from 'react'
import { useConnect, useSignMessage, useDisconnect, useConnectors } from 'wagmi'
import { useWallet } from '@solana/wallet-adapter-react'

const API = import.meta.env.VITE_BACKEND_URL || (import.meta.env.DEV ? '' : 'https://api.ratadoo.com')

function toBase58(bytes) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let num = BigInt(0)
  for (const b of bytes) num = num * 256n + BigInt(b)
  let str = ''
  while (num > 0n) { str = chars[Number(num % 58n)] + str; num /= 58n }
  for (const b of bytes) { if (b === 0) str = '1' + str; else break }
  return str || '1'
}

export default function WalletSign({ sessionId, mode }) {
  const [status, setStatus] = useState(null)
  const [challenge, setChallenge] = useState('')
  const [done, setDone] = useState(false)
  const [loading, setLoading] = useState(false)

  // ── wagmi (EVM) ──
  const connectors = useConnectors()
  const { connectAsync } = useConnect()
  const { disconnectAsync } = useDisconnect()
  const { signMessageAsync } = useSignMessage()

  // ── Solana wallet adapter ──
  const solana = useWallet()
  const installedSolanaWallets = solana.wallets.filter(w => w.readyState === 'Installed')

  const evmConnectorList = connectors.filter((c, _i, arr) => {
    if (c.id === 'injected' && arr.some(x => x.id !== 'injected' && x.name !== 'Injected')) return false
    return true
  })

  useEffect(() => {
    fetch(`${API}/api/wallet/challenge-info?s=${sessionId}`)
      .then(r => r.json())
      .then(data => {
        if (data.challenge) setChallenge(data.challenge)
        else setStatus({ type: 'error', msg: data.error || 'Challenge expired or invalid' })
      })
      .catch(() => setStatus({ type: 'error', msg: 'Failed to load. Check your connection.' }))
  }, [sessionId])

  async function verify(address, signature, chain) {
    setStatus({ type: 'loading', msg: 'Verifying...' })
    const res = await fetch(`${API}/api/wallet/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, address, signature, chain, ...(mode ? { mode } : {}) }),
    })
    const data = await res.json()
    if (data.ok) {
      setStatus({ type: 'success', msg: 'Signed in! You can return to the app.' })
      setDone(true)
    } else {
      throw new Error(data.error || 'Verification failed')
    }
  }

  // ── EVM connect + sign (all in one click context) ──
  async function handleEvmConnect(connector) {
    setLoading(true)
    try {
      setStatus({ type: 'loading', msg: `Connecting ${connector.name}...` })
      const result = await connectAsync({ connector })
      const address = result.accounts[0]
      setStatus({ type: 'loading', msg: 'Sign the message in your wallet...' })
      const sig = await signMessageAsync({ message: challenge })
      await verify(address, sig, 'evm')
    } catch (e) {
      const msg = e.shortMessage || e.message || 'Failed'
      setStatus({ type: 'error', msg: msg.includes('rejected') || msg.includes('denied') ? 'Connection cancelled' : msg })
    } finally {
      try { await disconnectAsync() } catch {}
      setLoading(false)
    }
  }

  // ── Solana connect + sign (all in one click context to avoid popup blocking) ──
  async function handleSolanaConnect(wallet) {
    setLoading(true)
    try {
      setStatus({ type: 'loading', msg: `Connecting ${wallet.adapter.name}...` })

      // Select and connect in the same click handler so browser allows the popup
      solana.select(wallet.adapter.name)

      // wallet-adapter's select is sync but connect needs the adapter ready
      // Call connect on the adapter directly to stay in click context
      await wallet.adapter.connect()

      const pubkey = wallet.adapter.publicKey
      if (!pubkey) throw new Error('No public key — wallet may have rejected')

      setStatus({ type: 'loading', msg: 'Sign the message in your wallet...' })
      const encoded = new TextEncoder().encode(challenge)
      const sig = await wallet.adapter.signMessage(encoded)
      await verify(pubkey.toString(), toBase58(sig), 'solana')
    } catch (e) {
      const msg = e.message || 'Failed'
      setStatus({ type: 'error', msg: msg.includes('rejected') || msg.includes('denied') ? 'Connection cancelled' : msg })
    } finally {
      try { await wallet.adapter.disconnect() } catch {}
      setLoading(false)
    }
  }

  return (
    <div className="ws-page">
      <div className="ws-card">
        <div className="ws-logo" />
        <p className="ws-subtitle">Sign in with your wallet</p>

        {!done && !loading && challenge && (
          <>
            {/* Solana wallets */}
            {installedSolanaWallets.length > 0 && (
              <div className="ws-buttons">
                {installedSolanaWallets.map(w => (
                  <button key={w.adapter.name} className="ws-btn ws-btn-sm" onClick={() => handleSolanaConnect(w)}>
                    {w.adapter.icon && <img src={w.adapter.icon} alt="" width="22" height="22" style={{ borderRadius: 4 }} />}
                    {w.adapter.name}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {status && (
          <div className={`ws-status ws-status-${status.type}`}>
            {status.type === 'loading' && <span className="ws-spinner" />}
            {status.msg}
          </div>
        )}

        {!done && status?.type === 'error' && challenge && (
          <button className="ws-btn" style={{ marginTop: 12 }} onClick={() => { setStatus(null); setLoading(false) }}>
            Try again
          </button>
        )}

        {done && <p className="ws-hint" style={{ marginTop: 12 }}>You can close this page now.</p>}

        <div style={{ marginTop: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: 0.45 }}>
          <svg width="16" height="16" viewBox="0 0 128 128" fill="none"><defs><linearGradient id="sol-g" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse"><stop stopColor="#9945FF"/><stop offset="0.5" stopColor="#7962E7"/><stop offset="1" stopColor="#00D18C"/></linearGradient></defs><path d="M25.5 99.5a4.3 4.3 0 0 1 3-1.3h93.3c1.9 0 2.9 2.3 1.5 3.7l-18.8 18.8a4.3 4.3 0 0 1-3 1.3H8.2c-1.9 0-2.9-2.3-1.5-3.7L25.5 99.5zm0-92a4.3 4.3 0 0 1 3-1.2h93.3c1.9 0 2.9 2.3 1.5 3.7L104.5 28.8a4.3 4.3 0 0 1-3 1.2H8.2c-1.9 0-2.9-2.3-1.5-3.7L25.5 7.5zm79 42a4.3 4.3 0 0 0-3-1.2H8.2c-1.9 0-2.9 2.3-1.5 3.7l18.8 18.8a4.3 4.3 0 0 0 3 1.2h93.3c1.9 0 2.9-2.3 1.5-3.7L104.5 49.5z" fill="url(#sol-g)"/></svg>
          <span style={{ fontSize: 11, letterSpacing: '0.02em' }}>Powered by Solana</span>
        </div>
      </div>
    </div>
  )
}
