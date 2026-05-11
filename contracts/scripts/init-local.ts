/**
 * Initialize the contract on localnet with a mock USDT mint.
 * Run after deploy: npx ts-node scripts/init-local.ts
 */
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { ReplydudePayments } from "../target/types/replydude_payments";
import {
  createInitializeAccountInstruction,
  createInitializeMintInstruction,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
  ACCOUNT_SIZE,
} from "@solana/spl-token";
import { createHash } from "crypto";

// The real admin wallet — contract admin gets transferred to this after init
const ADMIN_WALLET = new anchor.web3.PublicKey("3dSCqDaEeRRpn4TwYtCwMLcBLA96v4xJqQVUYcCnUBwt");

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.ReplydudePayments as Program<ReplydudePayments>;
  const admin = provider.wallet as anchor.Wallet;

  const [configPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  console.log("═══ ReplyDude Payments — Local Initialization ═══\n");
  console.log(`Program ID:  ${program.programId.toBase58()}`);
  console.log(`Admin:       ${admin.publicKey.toBase58()}`);
  console.log(`Config PDA:  ${configPda.toBase58()}`);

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

  // Use deterministic keypairs derived from seeds so addresses are always the same
  function deterministicKeypair(seed: string): anchor.web3.Keypair {
    const hash = createHash("sha256").update(seed).digest();
    return anchor.web3.Keypair.fromSeed(hash);
  }

  // 1. Create mock USDT mint with deterministic keypair
  console.log("\n1. Creating mock USDT mint...");
  const usdtMintKp = deterministicKeypair("replydude-mock-usdt-mint");
  const usdtMint = usdtMintKp.publicKey;

  // Create the mint manually with our deterministic keypair
  const mintLamports = await provider.connection.getMinimumBalanceForRentExemption(82); // MintLayout.span = 82
  const createMintTx = new anchor.web3.Transaction().add(
    anchor.web3.SystemProgram.createAccount({
      fromPubkey: admin.publicKey,
      newAccountPubkey: usdtMintKp.publicKey,
      space: 82,
      lamports: mintLamports,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMintInstruction(
      usdtMintKp.publicKey,
      6, // decimals
      admin.publicKey, // mint authority
      null, // freeze authority
    )
  );
  await provider.sendAndConfirm(createMintTx, [usdtMintKp]);
  console.log(`   Mock USDT Mint: ${usdtMint.toBase58()}`);

  // 2. Create treasury wallet with deterministic keypair
  const treasury = deterministicKeypair("replydude-treasury-wallet");
  console.log(`\n2. Treasury wallet: ${treasury.publicKey.toBase58()}`);

  // 3. Initialize the contract
  console.log("\n3. Initializing contract...");
  await program.methods
    .initialize(usdtMint)
    .accounts({
      config: configPda,
      admin: admin.publicKey,
      treasury: treasury.publicKey,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();
  console.log("   ✓ Contract initialized");

  // 3b. Transfer admin to the real admin wallet
  if (!admin.publicKey.equals(ADMIN_WALLET)) {
    console.log(`\n3b. Transferring admin to ${ADMIN_WALLET.toBase58()}...`);
    await program.methods
      .setAdmin(ADMIN_WALLET)
      .accounts({
        config: configPda,
        admin: admin.publicKey,
      })
      .rpc();
    console.log("   ✓ Admin transferred");
  }

  // 4. Create treasury USDT token account (owned by config PDA)
  console.log("\n4. Creating treasury USDT token account...");
  const treasuryUsdtKp = deterministicKeypair("replydude-treasury-usdt-account");
  const lamports = await provider.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
  const createAcctTx = new anchor.web3.Transaction().add(
    anchor.web3.SystemProgram.createAccount({
      fromPubkey: admin.publicKey,
      newAccountPubkey: treasuryUsdtKp.publicKey,
      space: ACCOUNT_SIZE,
      lamports,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccountInstruction(
      treasuryUsdtKp.publicKey,
      usdtMint,
      configPda,
      TOKEN_PROGRAM_ID,
    )
  );
  await provider.sendAndConfirm(createAcctTx, [treasuryUsdtKp]);
  console.log(`   Treasury USDT Account: ${treasuryUsdtKp.publicKey.toBase58()}`);

  // 5. Create a test payer with mock USDT
  console.log("\n5. Creating test payer with 1000 mock USDT...");
  const testPayer = deterministicKeypair("replydude-test-payer");
  const airdropSig = await provider.connection.requestAirdrop(testPayer.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL);
  await provider.connection.confirmTransaction(airdropSig);

  // Create payer USDT account
  const payerUsdtKp = deterministicKeypair("replydude-test-payer-usdt");
  const createPayerTx = new anchor.web3.Transaction().add(
    anchor.web3.SystemProgram.createAccount({
      fromPubkey: admin.publicKey,
      newAccountPubkey: payerUsdtKp.publicKey,
      space: ACCOUNT_SIZE,
      lamports,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccountInstruction(
      payerUsdtKp.publicKey,
      usdtMint,
      testPayer.publicKey,
      TOKEN_PROGRAM_ID,
    )
  );
  await provider.sendAndConfirm(createPayerTx, [payerUsdtKp]);

  await mintTo(
    provider.connection,
    (admin as any).payer,
    usdtMint,
    payerUsdtKp.publicKey,
    admin.publicKey,
    1000_000_000 // 1000 USDT
  );
  console.log(`   Test Payer:        ${testPayer.publicKey.toBase58()}`);
  console.log(`   Payer USDT Acct:   ${payerUsdtKp.publicKey.toBase58()}`);

  // Summary
  console.log("\n═══ Setup Complete ═══\n");
  console.log("Addresses to configure:\n");
  console.log("  In landing/src/components/BuyCredits.jsx:");
  console.log(`    PROGRAM_ID = '${program.programId.toBase58()}'`);
  console.log(`    USDT_MINT  = '${usdtMint.toBase58()}'`);
  console.log("");
  console.log("  In backend/.env:");
  console.log(`    SOLANA_RPC_URL=http://localhost:8899`);
  console.log(`    SOLANA_WS_URL=ws://localhost:8900`);
  console.log("");
  console.log("  Contract config PDA:");
  console.log(`    ${configPda.toBase58()}`);
  console.log("");
  console.log("  Treasury USDT account:");
  console.log(`    ${treasuryUsdtKp.publicKey.toBase58()}`);
  console.log("");
  console.log("  Test payer (has 1000 mock USDT):");
  console.log(`    Wallet:    ${testPayer.publicKey.toBase58()}`);
  console.log(`    USDT Acct: ${payerUsdtKp.publicKey.toBase58()}`);
  console.log(`    Secret:    [${Buffer.from(testPayer.secretKey).toString("base64")}]`);
}

main().catch(console.error);
