import { useState, useEffect } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { useConnection } from '@solana/wallet-adapter-react'
import { PublicKey, Transaction, TransactionInstruction, SystemProgram, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js'

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112')

// Compute associated token address without importing @solana/spl-token
function getATA(mint, owner, allowPda = false) {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID
  )[0]
}

const API = import.meta.env.VITE_BACKEND_URL || (import.meta.env.DEV ? '' : 'https://api.ratadoo.com')
const SOLANA_ENV = import.meta.env.VITE_SOLANA_ENV || 'prod'

// Contract addresses — dev uses mock USDT, prod uses real
const CONFIGS = {
  dev: {
    programId: 'FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN',
    usdtMint: '7YbGpotTfyBSKMrWCAvEUikF8Pzfod63TmyGf6FRKUp8',
    treasuryUsdt: 'wBuCZHsGPnjSCNgtJ4K4QZm6XZmhC8a5s33oBPXgDEa', // Deterministic
  },
  prod: {
    programId: 'FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN',
    usdtMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    treasuryUsdt: 'AdqZnDvsP5xj914yzAJFxjTQUZqNNqijPR9EqVjGM4KS',
  },
}
const cfg = CONFIGS[SOLANA_ENV] || CONFIGS.prod
const PROGRAM_ID = new PublicKey(cfg.programId)
const USDT_MINT = new PublicKey(cfg.usdtMint)
const [CONFIG_PDA] = PublicKey.findProgramAddressSync([new TextEncoder().encode('config')], PROGRAM_ID)

// Helper: encode instruction data without Buffer
function encodePayWithUsdt(userId, usdtAmount) {
  // Anchor discriminator for "pay_with_usdt" = sha256("global:pay_with_usdt")[0..8]
  const disc = new Uint8Array([146, 105, 59, 172, 95, 203, 121, 237])
  const userIdBytes = new TextEncoder().encode(userId)
  const userIdLen = new Uint8Array(4)
  new DataView(userIdLen.buffer).setUint32(0, userIdBytes.length, true)
  const amountBytes = new Uint8Array(8)
  new DataView(amountBytes.buffer).setBigUint64(0, BigInt(usdtAmount), true)
  const data = new Uint8Array(disc.length + userIdLen.length + userIdBytes.length + amountBytes.length)
  let offset = 0
  data.set(disc, offset); offset += disc.length
  data.set(userIdLen, offset); offset += userIdLen.length
  data.set(userIdBytes, offset); offset += userIdBytes.length
  data.set(amountBytes, offset)
  return data
}

// Raydium AMM v4 SOL/USDT pool (mainnet)
const RAYDIUM = {
  program: new PublicKey('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8'),
  amm: new PublicKey('7XawhbbxtsRcQA8KTkHT9f9nc6d69UwqCDh6U5EEbEmX'),
  authority: new PublicKey('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'),
  openOrders: new PublicKey('3oWQRLewGsUMA2pebcpGPPGrzyRNfbs7fQEMUxPAGgff'),
  targetOrders: new PublicKey('9x4knb3nuNAzxsV7YFuGLgnYqKArGemY54r2vFExM1dp'),
  poolCoin: new PublicKey('876Z9waBygfzUrwwKFfnRcc7cfY4EQf6Kz1w7GRgbVYW'),
  poolPc: new PublicKey('CB86HtaqpXbNWbq67L18y5x2RhqoJ6smb7xHUcyWdQAQ'),
  serum: new PublicKey('srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX'),
  market: new PublicKey('2AdaV97p6SfkuMQJdu8DHhBhmJe7oWdvbm52MJfYQmfA'),
  bids: new PublicKey('F4LnU7SarP7nLmGPnDHxnCqZ8gRwiFRgbo5seifyicfo'),
  asks: new PublicKey('BKgZNz8tqJFoZ9gEHKR6k33wBMeXKAaSWpW5zMhSRhr3'),
  eventQueue: new PublicKey('9zw6ztEpHfcKccahzTKgPkQNYhJMPwL4iJJc8BAztNYY'),
  coinVault: new PublicKey('4zVFCGJVQhSvsJ625qTH4WKgvfPQpNpAVUfjpgCxbKh8'),
  pcVault: new PublicKey('9aoqhYjXBqWsTVCEjwtxrotx6sVPGVLmbpVSpSRzTv54'),
  vaultSigner: new PublicKey('n8meSpYX5n3oRoToN21PFQ5SSYBDf675eub3WMoJJoA'),
}

// Anchor discriminator for "pay_with_sol"
const PAY_WITH_SOL_DISC = new Uint8Array([90, 168, 147, 44, 140, 41, 241, 76])

function encodePayWithSol(userId, minUsdtOut) {
  const userIdBytes = new TextEncoder().encode(userId)
  const userIdLen = new Uint8Array(4)
  new DataView(userIdLen.buffer).setUint32(0, userIdBytes.length, true)
  const amountBytes = new Uint8Array(8)
  new DataView(amountBytes.buffer).setBigUint64(0, BigInt(minUsdtOut), true)
  const data = new Uint8Array(PAY_WITH_SOL_DISC.length + userIdLen.length + userIdBytes.length + amountBytes.length)
  let offset = 0
  data.set(PAY_WITH_SOL_DISC, offset); offset += PAY_WITH_SOL_DISC.length
  data.set(userIdLen, offset); offset += userIdLen.length
  data.set(userIdBytes, offset); offset += userIdBytes.length
  data.set(amountBytes, offset)
  return data
}

const USDT_DECIMALS = 6
const PRESETS = [5, 10, 25, 50, 100]

export default function BuyCredits() {
  const [amount, setAmount] = useState(10)
  const [payMethod, setPayMethod] = useState('usdt') // 'usdt' | 'sol'
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(false)
  const [treasuryUsdt, setTreasuryUsdt] = useState(null)

  const { connection } = useConnection()
  const solana = useWallet()

  // Get user_id from URL params
  const params = new URLSearchParams(window.location.search)
  const userId = params.get('uid') || ''

  // Fetch treasury USDT account on mount
  useEffect(() => {
    if (cfg.treasuryUsdt) {
      setTreasuryUsdt(new PublicKey(cfg.treasuryUsdt))
    }
  }, [])

  async function payWithUsdt() {
    if (!solana.publicKey || !solana.signTransaction) {
      setStatus({ type: 'error', msg: 'Connect your Solana wallet first' })
      return
    }
    if (!userId) {
      setStatus({ type: 'error', msg: 'Missing user ID — open this page from the app' })
      return
    }
    if (amount < 1) {
      setStatus({ type: 'error', msg: 'Minimum $1' })
      return
    }

    setLoading(true)
    setStatus({ type: 'loading', msg: 'Building transaction...' })

    try {
      const usdtAmount = Math.round(amount * Math.pow(10, USDT_DECIMALS))

      // Get payer's USDT token account
      const payerUsdt = getATA(USDT_MINT, solana.publicKey)

      // Check if payer has USDT account
      const payerUsdtInfo = await connection.getAccountInfo(payerUsdt)
      if (!payerUsdtInfo) {
        setStatus({ type: 'error', msg: 'You don\'t have a USDT token account. Get some USDT first.' })
        setLoading(false)
        return
      }

      // Build the pay_with_usdt instruction data
      const data = encodePayWithUsdt(userId, usdtAmount)

      // Ensure treasury USDT account exists
      if (!treasuryUsdt) {
        setStatus({ type: 'error', msg: 'Treasury not configured' })
        setLoading(false)
        return
      }

      const ix = new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: true },
          { pubkey: solana.publicKey, isSigner: true, isWritable: true },
          { pubkey: payerUsdt, isSigner: false, isWritable: true },
          { pubkey: treasuryUsdt, isSigner: false, isWritable: true },
          { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data,
      })

      const tx = new Transaction().add(ix)
      tx.feePayer = solana.publicKey

      setStatus({ type: 'loading', msg: 'Sign the transaction in your wallet...' })
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
      tx.recentBlockhash = blockhash

      const sig = await solana.sendTransaction(tx, connection, {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 5,
      })

      setStatus({ type: 'loading', msg: 'Confirming transaction...' })
      const confirmation = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed')

      if (confirmation.value.err) {
        setStatus({ type: 'error', msg: 'Transaction failed on-chain. Your funds were not charged.', sig })
      } else {
        setStatus({
          type: 'success',
          msg: `$${amount} credited! Your balance will update in a few seconds.`,
          sig,
        })
      }
    } catch (e) {
      const msg = e.message || 'Transaction failed'
      setStatus({ type: 'error', msg: msg.includes('rejected') ? 'Transaction cancelled' : msg })
    } finally {
      setLoading(false)
    }
  }

  async function payWithSol() {
    if (!solana.publicKey || !solana.signTransaction) {
      setStatus({ type: 'error', msg: 'Connect your Solana wallet first' })
      return
    }
    if (!userId) {
      setStatus({ type: 'error', msg: 'Missing user ID — open this page from the app' })
      return
    }
    if (amount < 1) {
      setStatus({ type: 'error', msg: 'Minimum $1' })
      return
    }
    if (!treasuryUsdt) {
      setStatus({ type: 'error', msg: 'Treasury not configured' })
      return
    }

    setLoading(true)
    setStatus({ type: 'loading', msg: 'Fetching SOL price...' })

    try {
      // Get SOL price from CoinGecko to estimate how much SOL to send
      let solPrice
      try {
        const priceRes = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd')
        const priceData = await priceRes.json()
        solPrice = priceData.solana.usd
      } catch {
        setStatus({ type: 'error', msg: 'Could not fetch SOL price. Try again.' })
        setLoading(false)
        return
      }

      // Calculate SOL needed with 2% slippage buffer
      const solNeeded = (amount / solPrice) * 1.02
      const lamports = Math.ceil(solNeeded * LAMPORTS_PER_SOL)
      const minUsdtOut = Math.round(amount * Math.pow(10, USDT_DECIMALS)) // $amount in USDT smallest units

      setStatus({ type: 'loading', msg: `Building transaction (~${solNeeded.toFixed(4)} SOL for $${amount})...` })

      // Check user has enough SOL
      const balance = await connection.getBalance(solana.publicKey)
      if (balance < lamports + 10_000_000) { // +0.01 SOL for fees/rent
        setStatus({ type: 'error', msg: `Insufficient SOL. Need ~${solNeeded.toFixed(4)} SOL, you have ${(balance / LAMPORTS_PER_SOL).toFixed(4)}` })
        setLoading(false)
        return
      }

      // Create a temporary wSOL token account
      const wsolAccount = Keypair.generate()
      const rentExempt = await connection.getMinimumBalanceForRentExemption(165) // TokenAccount size

      // Build transaction: create wSOL account → init → transfer SOL → sync → pay_with_sol → close
      const tx = new Transaction()

      // 1. Create account for wSOL
      tx.add(SystemProgram.createAccount({
        fromPubkey: solana.publicKey,
        newAccountPubkey: wsolAccount.publicKey,
        lamports: rentExempt + lamports,
        space: 165,
        programId: TOKEN_PROGRAM_ID,
      }))

      // 2. Initialize as token account (wSOL mint, owned by payer)
      const initData = new Uint8Array(1)
      initData[0] = 1 // InitializeAccount instruction
      tx.add(new TransactionInstruction({
        programId: TOKEN_PROGRAM_ID,
        keys: [
          { pubkey: wsolAccount.publicKey, isSigner: false, isWritable: true },
          { pubkey: WSOL_MINT, isSigner: false, isWritable: false },
          { pubkey: solana.publicKey, isSigner: false, isWritable: false },
          { pubkey: new PublicKey('SysvarRent111111111111111111111111111111111'), isSigner: false, isWritable: false },
        ],
        data: initData,
      }))

      // 3. Call pay_with_sol on our contract
      const ixData = encodePayWithSol(userId, minUsdtOut)
      tx.add(new TransactionInstruction({
        programId: PROGRAM_ID,
        keys: [
          { pubkey: CONFIG_PDA, isSigner: false, isWritable: true },
          { pubkey: solana.publicKey, isSigner: true, isWritable: true },
          { pubkey: wsolAccount.publicKey, isSigner: false, isWritable: true },
          { pubkey: treasuryUsdt, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.program, isSigner: false, isWritable: false },
          { pubkey: RAYDIUM.amm, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.authority, isSigner: false, isWritable: false },
          { pubkey: RAYDIUM.openOrders, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.targetOrders, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.poolCoin, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.poolPc, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.serum, isSigner: false, isWritable: false },
          { pubkey: RAYDIUM.market, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.bids, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.asks, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.eventQueue, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.coinVault, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.pcVault, isSigner: false, isWritable: true },
          { pubkey: RAYDIUM.vaultSigner, isSigner: false, isWritable: false },
          { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data: ixData,
      }))

      // 4. Close the temporary wSOL account (returns rent to payer)
      const closeData = new Uint8Array(1)
      closeData[0] = 9 // CloseAccount instruction
      tx.add(new TransactionInstruction({
        programId: TOKEN_PROGRAM_ID,
        keys: [
          { pubkey: wsolAccount.publicKey, isSigner: false, isWritable: true },
          { pubkey: solana.publicKey, isSigner: false, isWritable: true },
          { pubkey: solana.publicKey, isSigner: true, isWritable: false },
        ],
        data: closeData,
      }))

      tx.feePayer = solana.publicKey

      setStatus({ type: 'loading', msg: 'Sign the transaction in your wallet...' })

      // Use sendTransaction which handles blockhash + signing + sending in one step.
      // We need to partialSign with wsolAccount first, so we set blockhash right before.
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
      tx.recentBlockhash = blockhash
      tx.partialSign(wsolAccount)

      // sendTransaction signs with wallet, sends, and returns signature
      const sig = await solana.sendTransaction(tx, connection, {
        skipPreflight: false, // let it simulate to catch errors early
        preflightCommitment: 'confirmed',
        maxRetries: 5,
      })

      setStatus({ type: 'loading', msg: 'Confirming transaction...' })
      const confirmation = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed')

      if (confirmation.value.err) {
        setStatus({ type: 'error', msg: 'SOL swap failed on-chain. Your SOL was returned.', sig })
      } else {
        setStatus({
          type: 'success',
          msg: `$${amount} credited! Your balance will update in a few seconds.`,
          sig,
        })
      }
    } catch (e) {
      const msg = e.message || 'Transaction failed'
      if (msg.includes('rejected') || msg.includes('cancelled')) {
        setStatus({ type: 'error', msg: 'Transaction cancelled' })
      } else if (msg.includes('SlippageExceeded') || msg.includes('0x1776')) {
        setStatus({ type: 'error', msg: 'Price moved too much. Try again.' })
      } else {
        setStatus({ type: 'error', msg })
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="ws-page">
      <div className="ws-card" style={{ maxWidth: 420 }}>
        <div className="ws-logo" />
        <p className="ws-subtitle">Buy Credits</p>
        <p style={{ fontSize: 12, color: '#888', marginBottom: 16, textAlign: 'center' }}>
          1 credit = $1 USDT &bull; Credits are used for AI comment generation
        </p>

        {userId ? (
          <>
            {/* SOL / USDT toggle */}
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
              <div style={{ display: 'inline-flex', borderRadius: 10, border: '1px solid rgba(255,255,255,.12)', overflow: 'hidden' }}>
                {['usdt', 'sol'].map(m => (
                  <button
                    key={m}
                    onClick={() => setPayMethod(m)}
                    style={{
                      padding: '8px 20px',
                      fontSize: 13,
                      fontWeight: 600,
                      border: 'none',
                      cursor: 'pointer',
                      background: payMethod === m ? (m === 'usdt' ? 'rgba(38,166,154,.15)' : 'rgba(153,69,255,.15)') : 'transparent',
                      color: payMethod === m ? (m === 'usdt' ? '#26a69a' : '#9945FF') : '#888',
                    }}
                  >
                    {m === 'usdt' ? '💲 USDT' : '◎ SOL'}
                  </button>
                ))}
              </div>
            </div>

            {/* Amount presets */}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 12 }}>
              {PRESETS.map(p => (
                <button
                  key={p}
                  onClick={() => setAmount(p)}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 8,
                    border: `1px solid ${amount === p ? '#3b82f6' : 'rgba(255,255,255,.15)'}`,
                    background: amount === p ? 'rgba(59,130,246,.15)' : 'transparent',
                    color: amount === p ? '#3b82f6' : '#ccc',
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  ${p}
                </button>
              ))}
            </div>

            {/* Custom amount */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, justifyContent: 'center' }}>
              <span style={{ fontSize: 13, color: '#888' }}>Custom:</span>
              <input
                type="number"
                min="1"
                max="10000"
                value={amount}
                onChange={(e) => setAmount(Math.max(1, Number(e.target.value)))}
                style={{
                  width: 80,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,.15)',
                  background: 'rgba(255,255,255,.05)',
                  color: '#fff',
                  fontSize: 14,
                  textAlign: 'center',
                }}
              />
              <span style={{ fontSize: 13, color: '#888' }}>USDT</span>
            </div>

            {/* Summary */}
            <div style={{
              background: 'rgba(59,130,246,.08)',
              borderRadius: 10,
              padding: '12px 16px',
              marginBottom: 16,
              textAlign: 'center',
              fontSize: 13,
            }}>
              <div style={{ color: '#888', marginBottom: 4 }}>You'll receive</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#3b82f6' }}>{amount} credits</div>
              <div style={{ color: '#888', marginTop: 4 }}>
                {payMethod === 'usdt' ? `for $${amount} USDT` : `for ~$${amount} worth of SOL`}
              </div>
              {payMethod === 'sol' && (
                <div style={{ color: '#666', fontSize: 11, marginTop: 4 }}>SOL is swapped to USDT on-chain at current market rate</div>
              )}
            </div>

            {/* Wallet connection + pay */}
            {!solana.connected ? (
              <div className="ws-buttons">
                <p className="ws-section-label" style={{ textAlign: 'center' }}>Connect Solana wallet to pay</p>
                {solana.wallets.filter(w => w.readyState === 'Installed').map(w => (
                  <button
                    key={w.adapter.name}
                    className="ws-btn ws-btn-sm"
                    onClick={() => { solana.select(w.adapter.name); solana.connect() }}
                  >
                    {w.adapter.icon && <img src={w.adapter.icon} alt="" width="22" height="22" style={{ borderRadius: 4 }} />}
                    {w.adapter.name}
                  </button>
                ))}
              </div>
            ) : (
              <button
                className="ws-btn"
                onClick={payMethod === 'usdt' ? payWithUsdt : payWithSol}
                disabled={loading}
                style={{ width: '100%', fontSize: 15, padding: '12px 0', fontWeight: 600 }}
              >
                {loading ? 'Processing...' : payMethod === 'usdt' ? `Pay $${amount} USDT` : `Pay ~$${amount} in SOL`}
              </button>
            )}

            {solana.connected && (
              <p style={{ fontSize: 11, color: '#666', textAlign: 'center', marginTop: 8 }}>
                Connected: {solana.publicKey.toBase58().slice(0, 6)}...{solana.publicKey.toBase58().slice(-4)}
                {' '}<span style={{ cursor: 'pointer', color: '#3b82f6' }} onClick={() => solana.disconnect()}>disconnect</span>
              </p>
            )}
          </>
        ) : (
          <p style={{ color: '#ef4444', textAlign: 'center', fontSize: 13 }}>
            Open this page from the ReplyDude app to buy credits.
          </p>
        )}

        {/* Status */}
        {status && (
          <div className={`ws-status ws-status-${status.type}`} style={{ marginTop: 12 }}>
            {status.type === 'loading' && <span className="ws-spinner" />}
            {status.msg}
            {status.sig && (
              <a
                href={`https://explorer.solana.com/tx/${status.sig}`}
                target="_blank"
                rel="noopener"
                style={{ display: 'block', fontSize: 11, marginTop: 4, color: '#3b82f6' }}
              >
                View on Solana Explorer
              </a>
            )}
          </div>
        )}

        {status?.type === 'error' && (
          <button className="ws-btn" style={{ marginTop: 8, width: '100%' }} onClick={() => { setStatus(null); setLoading(false) }}>
            Try again
          </button>
        )}

        <div style={{ marginTop: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: 0.45 }}>
          <svg width="16" height="16" viewBox="0 0 128 128" fill="none"><defs><linearGradient id="sol-g" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse"><stop stopColor="#9945FF"/><stop offset="0.5" stopColor="#7962E7"/><stop offset="1" stopColor="#00D18C"/></linearGradient></defs><path d="M25.5 99.5a4.3 4.3 0 0 1 3-1.3h93.3c1.9 0 2.9 2.3 1.5 3.7l-18.8 18.8a4.3 4.3 0 0 1-3 1.3H8.2c-1.9 0-2.9-2.3-1.5-3.7L25.5 99.5zm0-92a4.3 4.3 0 0 1 3-1.2h93.3c1.9 0 2.9 2.3 1.5 3.7L104.5 28.8a4.3 4.3 0 0 1-3 1.2H8.2c-1.9 0-2.9-2.3-1.5-3.7L25.5 7.5zm79 42a4.3 4.3 0 0 0-3-1.2H8.2c-1.9 0-2.9 2.3-1.5 3.7l18.8 18.8a4.3 4.3 0 0 0 3 1.2h93.3c1.9 0 2.9-2.3 1.5-3.7L104.5 49.5z" fill="url(#sol-g)"/></svg>
          <span style={{ fontSize: 11, letterSpacing: '0.02em' }}>Powered by Solana</span>
        </div>
      </div>
    </div>
  )
}
