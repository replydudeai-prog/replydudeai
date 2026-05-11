/**
 * Initialize the contract on mainnet with real USDT.
 * Run after deploy: ANCHOR_PROVIDER_URL=<rpc> ANCHOR_WALLET=~/.config/solana/id.json npx tsx scripts/init-mainnet.ts
 */
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { ReplydudePayments } from "../target/types/replydude_payments";
import {
  createInitializeAccountInstruction,
  TOKEN_PROGRAM_ID,
  ACCOUNT_SIZE,
} from "@solana/spl-token";
import { createHash } from "crypto";

// Real USDT mint on mainnet
const USDT_MINT = new anchor.web3.PublicKey("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");

// Admin wallet — contract admin gets transferred to this after init
const ADMIN_WALLET = new anchor.web3.PublicKey("3dSCqDaEeRRpn4TwYtCwMLcBLA96v4xJqQVUYcCnUBwt");

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.ReplydudePayments as Program<ReplydudePayments>;
  const deployer = provider.wallet as anchor.Wallet;

  const [configPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  console.log("═══ ReplyDude Payments — Mainnet Initialization ═══\n");
  console.log(`Program ID:    ${program.programId.toBase58()}`);
  console.log(`Deployer:      ${deployer.publicKey.toBase58()}`);
  console.log(`Admin (final): ${ADMIN_WALLET.toBase58()}`);
  console.log(`Config PDA:    ${configPda.toBase58()}`);
  console.log(`USDT Mint:     ${USDT_MINT.toBase58()}`);

  // Check if already initialized
  try {
    const existing = await program.account.paymentConfig.fetch(configPda);
    console.log(`\n⚠ Already initialized!`);
    console.log(`  Admin:       ${existing.admin.toBase58()}`);
    console.log(`  Treasury:    ${existing.treasury.toBase58()}`);
    console.log(`  USDT Mint:   ${existing.usdtMint.toBase58()}`);
    console.log(`  Payments:    ${existing.totalPayments.toString()}`);
    console.log(`  Total USDT:  ${existing.totalUsdtReceived.toString()}`);
    console.log(`  Paused:      ${existing.paused}`);
    return;
  } catch {
    // Not initialized yet — continue
  }

  // Use deterministic keypair for treasury so address is reproducible
  function deterministicKeypair(seed: string): anchor.web3.Keypair {
    const hash = createHash("sha256").update(seed).digest();
    return anchor.web3.Keypair.fromSeed(hash);
  }

  // 1. Initialize the contract (deployer is initial admin)
  const treasury = deterministicKeypair("replydude-mainnet-treasury-wallet");
  console.log(`\n1. Initializing contract...`);
  console.log(`   Treasury wallet: ${treasury.publicKey.toBase58()}`);
  await program.methods
    .initialize(USDT_MINT)
    .accounts({
      config: configPda,
      admin: deployer.publicKey,
      treasury: treasury.publicKey,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();
  console.log("   ✓ Contract initialized");

  // 2. Transfer admin to the real admin wallet
  if (!deployer.publicKey.equals(ADMIN_WALLET)) {
    console.log(`\n2. Transferring admin to ${ADMIN_WALLET.toBase58()}...`);
    await program.methods
      .setAdmin(ADMIN_WALLET)
      .accounts({
        config: configPda,
        admin: deployer.publicKey,
      })
      .rpc();
    console.log("   ✓ Admin transferred");
  }

  // 3. Create treasury USDT token account (owned by config PDA)
  console.log("\n3. Creating treasury USDT token account...");
  const treasuryUsdtKp = deterministicKeypair("replydude-mainnet-treasury-usdt");
  const lamports = await provider.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
  const createAcctTx = new anchor.web3.Transaction().add(
    anchor.web3.SystemProgram.createAccount({
      fromPubkey: deployer.publicKey,
      newAccountPubkey: treasuryUsdtKp.publicKey,
      space: ACCOUNT_SIZE,
      lamports,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccountInstruction(
      treasuryUsdtKp.publicKey,
      USDT_MINT,
      configPda,
      TOKEN_PROGRAM_ID,
    )
  );
  await provider.sendAndConfirm(createAcctTx, [treasuryUsdtKp]);
  console.log(`   Treasury USDT Account: ${treasuryUsdtKp.publicKey.toBase58()}`);

  // Summary
  console.log("\n═══ Mainnet Setup Complete ═══\n");
  console.log("Update these in your config:\n");
  console.log("  landing/src/components/BuyCredits.jsx → prod config:");
  console.log(`    treasuryUsdt: '${treasuryUsdtKp.publicKey.toBase58()}'`);
  console.log("");
  console.log("  backend/.env:");
  console.log(`    SOLANA_RPC_URL=<your-mainnet-rpc>`);
  console.log("");
  console.log(`  Admin wallet: ${ADMIN_WALLET.toBase58()}`);
  console.log(`  Config PDA:   ${configPda.toBase58()}`);
}

main().catch(console.error);
