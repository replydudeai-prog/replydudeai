/**
 * Solana on-chain payment listener (polling-based).
 * Polls for new transactions on the ReplyDude payment contract
 * and credits user balances accordingly.
 *
 * 1 USDT (6 decimals) = 1 credit ($1)
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { BorshCoder, EventParser } from "@coral-xyz/anchor";
import { users, balanceTransactions, kvStore } from "../db.js";
import { ObjectId } from "mongodb";
import { broadcast } from "../ws.js";

import idl from "./replydude_payments.json" with { type: "json" };

const PROGRAM_ID = new PublicKey(idl.address);
const USDT_DECIMALS = 6;
const POLL_INTERVAL_MS = 10_000;
const MAX_RETRY_COUNT = 10;

// Cache these — they're expensive to create and stateless
const coder = new BorshCoder(idl as any);
const eventParser = new EventParser(PROGRAM_ID, coder);

let rpcUrl: string = "";
let connection: Connection | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastSignature: string | null = null;

// Track retry counts for stuck transactions
const retryCounts = new Map<string, number>();

function isLocalnet(): boolean {
  return rpcUrl.includes("localhost") || rpcUrl.includes("127.0.0.1");
}

function cursorKey(): string {
  return isLocalnet() ? "payment_cursor:localnet" : "payment_cursor:mainnet";
}

async function loadCursor(): Promise<void> {
  const doc = await kvStore().findOne({ _id: cursorKey() });
  if (doc) {
    lastSignature = doc.value;
    console.log(`[payment-listener] Resumed from signature ${lastSignature.slice(0, 20)}...`);
  }
}

async function saveCursor(sig: string): Promise<void> {
  lastSignature = sig;
  await kvStore().updateOne(
    { _id: cursorKey() },
    { $set: { value: sig, updatedAt: new Date() } },
    { upsert: true },
  );
}

/** Wipe localnet-only payment data — local validator resets so old records are stale */
async function clearLocalnetData(): Promise<void> {
  // Only delete records tagged as localnet — never touch prod records
  const deleted = await balanceTransactions().deleteMany({ rpcEnv: "localnet" });
  await kvStore().deleteOne({ _id: "payment_cursor:localnet" });
  lastSignature = null;

  if (deleted.deletedCount > 0) {
    console.log(`[payment-listener] Cleared ${deleted.deletedCount} localnet payment records`);
  }
  console.log(`[payment-listener] Localnet — starting fresh, reading all contract txs`);
}

export async function startPaymentListener(): Promise<void> {
  rpcUrl = process.env.SOLANA_RPC_URL || "";
  if (!rpcUrl) {
    console.log("[payment-listener] SOLANA_RPC_URL not set — payment listener disabled");
    return;
  }

  connection = new Connection(rpcUrl, "confirmed");

  if (isLocalnet()) {
    await clearLocalnetData();
  } else {
    await loadCursor();
  }

  // Don't log full RPC URL — it may contain API keys
  const rpcHost = new URL(rpcUrl).host;
  console.log(`[payment-listener] Starting (polling every ${POLL_INTERVAL_MS / 1000}s)`);
  console.log(`[payment-listener] Program: ${PROGRAM_ID.toBase58()}`);
  console.log(`[payment-listener] RPC: ${rpcHost}`);

  pollForPayments().catch((err) => {
    console.error("[payment-listener] Initial poll error:", (err as Error).message);
  });

  pollTimer = setInterval(() => {
    pollForPayments().catch((err) => {
      console.error("[payment-listener] Poll error:", (err as Error).message);
    });
  }, POLL_INTERVAL_MS);
}

export function stopPaymentListener(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  console.log("[payment-listener] Stopped");
}

async function pollForPayments(): Promise<void> {
  if (!connection) return;

  try {
    // Fetch recent signatures — paginate if no cursor (first run / catchup)
    const opts: { limit: number; until?: string; before?: string } = { limit: 50 };
    if (lastSignature) opts.until = lastSignature;

    const signatures = await connection.getSignaturesForAddress(PROGRAM_ID, opts, "confirmed");
    if (!signatures.length) return;

    // Process oldest first so cursor advances correctly
    const sorted = [...signatures].reverse();

    for (const sig of sorted) {
      if (sig.err) {
        await saveCursor(sig.signature); // Skip failed txs
        continue;
      }

      // Already processed in DB — advance cursor
      const existing = await balanceTransactions().findOne({ solanaSignature: sig.signature });
      if (existing) {
        await saveCursor(sig.signature);
        continue;
      }

      try {
        const result = await processTransaction(sig.signature);

        if (result === "credited" || result === "no-payment-event") {
          // Successfully credited, or non-payment tx (initialize, admin ops)
          await saveCursor(sig.signature);
          retryCounts.delete(sig.signature);
        } else {
          // PaymentReceived found but couldn't credit (bad data, user not found, etc)
          const retries = (retryCounts.get(sig.signature) ?? 0) + 1;
          retryCounts.set(sig.signature, retries);

          if (retries >= MAX_RETRY_COUNT) {
            console.error(`[payment-listener] Giving up on ${sig.signature.slice(0, 20)}... after ${retries} retries — advancing cursor`);
            await saveCursor(sig.signature);
            retryCounts.delete(sig.signature);
          } else {
            console.log(`[payment-listener] Will retry ${sig.signature.slice(0, 20)}... (attempt ${retries}/${MAX_RETRY_COUNT})`);
            return; // Stop processing — retry this sig next poll
          }
        }
      } catch (err) {
        console.error(`[payment-listener] Error processing ${sig.signature.slice(0, 20)}...:`, (err as Error).message);
        // Don't advance cursor on error — retry next poll
        return;
      }
    }
  } catch (err) {
    const msg = (err as Error).message;
    if (!msg.includes("429") && !msg.includes("ECONNREFUSED")) {
      console.error("[payment-listener] Poll error:", msg);
    }
  }
}

type ProcessResult = "credited" | "no-payment-event" | "failed";

async function processTransaction(signature: string): Promise<ProcessResult> {
  if (!connection) return "failed";

  const tx = await connection.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });

  if (!tx || !tx.meta) return "no-payment-event";

  const events: Array<{ name: string; data: Record<string, unknown> }> = [];
  if (tx.meta.logMessages) {
    for (const event of eventParser.parseLogs(tx.meta.logMessages)) {
      events.push({ name: event.name, data: event.data as Record<string, unknown> });
    }
  }

  let hasPayment = false;
  let credited = false;
  for (const event of events) {
    if (event.name === "PaymentReceived") {
      hasPayment = true;
      const ok = await handlePaymentReceived(event.data, signature);
      if (ok) credited = true;
    }
  }

  if (!hasPayment) return "no-payment-event";
  return credited ? "credited" : "failed";
}

// Case-insensitive field lookup (Anchor EventParser casing varies by version)
function getField(data: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (name in data) return data[name];
  }
  const keys = Object.keys(data);
  for (const name of names) {
    const lower = name.toLowerCase();
    const match = keys.find((k) => k.toLowerCase() === lower);
    if (match) return data[match];
  }
  return undefined;
}

/** Returns true if balance was credited successfully */
async function handlePaymentReceived(
  data: Record<string, unknown>,
  signature: string,
): Promise<boolean> {
  const userId = String(getField(data, "userId", "user_id", "userid") ?? "");
  const usdtAmount = Number(getField(data, "usdtAmount", "usdt_amount", "usdtamount") ?? 0);
  const paymentMethod = getField(data, "paymentMethod", "payment_method") as Record<string, unknown> | undefined;
  const payerRaw = getField(data, "payer");
  const payer = (payerRaw as { toBase58?: () => string })?.toBase58?.() ?? String(payerRaw ?? "");
  const timestamp = Number(getField(data, "timestamp") ?? 0);
  const paymentNumber = Number(getField(data, "paymentNumber", "payment_number") ?? 0);

  if (!userId || usdtAmount <= 0) {
    console.error(`[payment-listener] Invalid event: userId=${userId} amount=${usdtAmount} keys=${Object.keys(data)}`);
    return false;
  }

  const credits = usdtAmount / Math.pow(10, USDT_DECIMALS);

  if (credits < 1) {
    console.log(`[payment-listener] Payment too small: ${credits} credits`);
    return false;
  }

  // Idempotency — check if already credited
  const existingTx = await balanceTransactions().findOne({ solanaSignature: signature });
  if (existingTx) {
    console.log(`[payment-listener] Already processed ${signature.slice(0, 20)}...`);
    return true; // Already done — treat as success
  }

  const method = paymentMethod ? Object.keys(paymentMethod)[0] : "unknown";
  const rpcEnv = isLocalnet() ? "localnet" : "mainnet";
  const ts = timestamp ? new Date(timestamp * 1000) : new Date();

  // Insert the balance_transaction FIRST — this is our idempotency record.
  // If the process crashes after this but before crediting, the tx won't be
  // reprocessed but we can reconcile from records with credited=false.
  const txDoc = {
    _id: new ObjectId().toHexString(),
    userId,
    type: "credit" as const,
    amount: credits,
    description: "",
    solanaSignature: signature,
    solanaPayer: payer,
    paymentMethod: method,
    paymentNumber,
    rpcEnv,
    ts,
  };

  // Check if user exists
  const user = await users().findOne({ _id: userId });
  if (!user) {
    console.error(`[payment-listener] User not found: ${userId} — $${credits} payment recorded for reconciliation`);
    txDoc.description = `Solana payment — user not found (needs manual reconciliation)`;
    await balanceTransactions().insertOne(txDoc as any);
    return true; // Recorded — don't retry, needs manual fix
  }

  // Record first, credit second — idempotency record exists before balance changes
  txDoc.description = `$${credits.toFixed(2)} via ${method} on Solana`;
  await balanceTransactions().insertOne(txDoc as any);
  await users().updateOne({ _id: userId }, { $inc: { balance: credits } });

  // Notify connected clients
  const updated = await users().findOne({ _id: userId }, { projection: { balance: 1 } });
  broadcast("balance-updated", userId, { balance: updated?.balance ?? 0 });

  console.log(`[payment-listener] ✓ Credited $${credits.toFixed(2)} to ${userId} (${method}, sig: ${signature.slice(0, 20)}...)`);
  return true;
}
