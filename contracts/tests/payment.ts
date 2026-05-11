import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { ReplydudePayments } from "../target/types/replydude_payments";
import {
  createMint,
  createAccount,
  createInitializeAccountInstruction,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
  ACCOUNT_SIZE,
} from "@solana/spl-token";
import { assert } from "chai";

describe("replydude-payments", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.ReplydudePayments as Program<ReplydudePayments>;
  const admin = provider.wallet as anchor.Wallet;

  let usdtMint: anchor.web3.PublicKey;
  let fakeMint: anchor.web3.PublicKey;
  let treasuryUsdt: anchor.web3.PublicKey;
  let payerUsdt: anchor.web3.PublicKey;
  let configPda: anchor.web3.PublicKey;
  let configBump: number;

  const payer = anchor.web3.Keypair.generate();
  const treasury = anchor.web3.Keypair.generate();

  async function createTokenAccountForPda(mint: anchor.web3.PublicKey, owner: anchor.web3.PublicKey): Promise<anchor.web3.PublicKey> {
    const kp = anchor.web3.Keypair.generate();
    const lamports = await provider.connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
    const tx = new anchor.web3.Transaction().add(
      anchor.web3.SystemProgram.createAccount({
        fromPubkey: admin.publicKey,
        newAccountPubkey: kp.publicKey,
        space: ACCOUNT_SIZE,
        lamports,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeAccountInstruction(kp.publicKey, mint, owner, TOKEN_PROGRAM_ID)
    );
    await provider.sendAndConfirm(tx, [kp]);
    return kp.publicKey;
  }

  before(async () => {
    const sig = await provider.connection.requestAirdrop(payer.publicKey, 5 * anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    [configPda, configBump] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("config")],
      program.programId
    );

    // Create mock USDT mint (6 decimals)
    usdtMint = await createMint(provider.connection, (admin as any).payer, admin.publicKey, null, 6);

    // Create a second fake mint for spoofing tests
    fakeMint = await createMint(provider.connection, (admin as any).payer, admin.publicKey, null, 6);

    // Treasury USDT account owned by config PDA
    treasuryUsdt = await createTokenAccountForPda(usdtMint, configPda);

    // Payer USDT account
    payerUsdt = await createAccount(provider.connection, (admin as any).payer, usdtMint, payer.publicKey);

    // Mint 10000 USDT to payer
    await mintTo(provider.connection, (admin as any).payer, usdtMint, payerUsdt, admin.publicKey, 10_000_000_000);
  });

  // ── Initialization ──────────────────────────────────────────

  it("initializes config", async () => {
    await program.methods
      .initialize(usdtMint)
      .accounts({
        config: configPda,
        admin: admin.publicKey,
        treasury: treasury.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();

    const config = await program.account.paymentConfig.fetch(configPda);
    assert.ok(config.admin.equals(admin.publicKey));
    assert.ok(config.treasury.equals(treasury.publicKey));
    assert.ok(config.usdtMint.equals(usdtMint));
    assert.equal(config.totalPayments.toNumber(), 0);
    assert.equal(config.totalUsdtReceived.toNumber(), 0);
    assert.equal(config.paused, false);
  });

  it("cannot initialize twice", async () => {
    try {
      await program.methods
        .initialize(usdtMint)
        .accounts({
          config: configPda,
          admin: admin.publicKey,
          treasury: treasury.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      // Anchor throws because PDA already exists
      assert.ok(e.toString().includes("already in use") || e.toString().includes("custom program error"));
    }
  });

  // ── USDT Payments ───────────────────────────────────────────

  it("pays $5 USDT", async () => {
    const amount = 5_000_000;
    const treasuryBefore = await getAccount(provider.connection, treasuryUsdt);

    await program.methods
      .payWithUsdt("user-123", new anchor.BN(amount))
      .accounts({
        config: configPda,
        payer: payer.publicKey,
        payerUsdtAccount: payerUsdt,
        treasuryUsdtAccount: treasuryUsdt,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([payer])
      .rpc();

    const treasuryAfter = await getAccount(provider.connection, treasuryUsdt);
    assert.equal(Number(treasuryAfter.amount) - Number(treasuryBefore.amount), amount);

    const config = await program.account.paymentConfig.fetch(configPda);
    assert.equal(config.totalPayments.toNumber(), 1);
    assert.equal(config.totalUsdtReceived.toNumber(), amount);
  });

  it("stats accumulate correctly", async () => {
    await program.methods
      .payWithUsdt("user-456", new anchor.BN(10_000_000))
      .accounts({
        config: configPda,
        payer: payer.publicKey,
        payerUsdtAccount: payerUsdt,
        treasuryUsdtAccount: treasuryUsdt,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([payer])
      .rpc();

    const config = await program.account.paymentConfig.fetch(configPda);
    assert.equal(config.totalPayments.toNumber(), 2);
    assert.equal(config.totalUsdtReceived.toNumber(), 15_000_000);
  });

  // ── Payment Validation ──────────────────────────────────────

  it("rejects below minimum ($0.50)", async () => {
    try {
      await program.methods
        .payWithUsdt("user", new anchor.BN(500_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("BelowMinimum") || e.toString().includes("6000"));
    }
  });

  it("rejects user_id over 64 chars", async () => {
    try {
      await program.methods
        .payWithUsdt("a".repeat(65), new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("UserIdTooLong") || e.toString().includes("6001"));
    }
  });

  it("rejects invalid user_id characters", async () => {
    try {
      await program.methods
        .payWithUsdt("user<script>", new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("InvalidUserId") || e.toString().includes("6002"));
    }
  });

  it("accepts valid user_id characters (alphanumeric, _, -, ., :)", async () => {
    await program.methods
      .payWithUsdt("0x2da4..ee3b:user_name-1", new anchor.BN(1_000_000))
      .accounts({
        config: configPda,
        payer: payer.publicKey,
        payerUsdtAccount: payerUsdt,
        treasuryUsdtAccount: treasuryUsdt,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([payer])
      .rpc();
    // No error = success
  });

  // ── Treasury Security ───────────────────────────────────────

  it("rejects payment to wrong treasury (not owned by config PDA)", async () => {
    // Create a USDT account owned by attacker, not config PDA
    const attacker = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(attacker.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    const attackerUsdt = await createAccount(
      provider.connection, (admin as any).payer, usdtMint, attacker.publicKey
    );

    try {
      await program.methods
        .payWithUsdt("user", new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: attackerUsdt, // WRONG — not owned by PDA
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("ConstraintRaw") || e.toString().includes("2003"));
    }
  });

  it("rejects payment with wrong mint token account", async () => {
    // Create payer account with fake mint
    const payerFake = await createAccount(
      provider.connection, (admin as any).payer, fakeMint, payer.publicKey
    );
    await mintTo(provider.connection, (admin as any).payer, fakeMint, payerFake, admin.publicKey, 100_000_000);

    try {
      await program.methods
        .payWithUsdt("user", new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerFake, // Wrong mint
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("ConstraintRaw") || e.toString().includes("2003"));
    }
  });

  // ── Pause Mechanism ─────────────────────────────────────────

  it("rejects payment when paused", async () => {
    await program.methods.setPaused(true).accounts({ config: configPda, admin: admin.publicKey }).rpc();

    try {
      await program.methods
        .payWithUsdt("user", new anchor.BN(5_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("Paused") || e.toString().includes("6003"));
    }

    await program.methods.setPaused(false).accounts({ config: configPda, admin: admin.publicKey }).rpc();
  });

  it("non-admin cannot pause", async () => {
    const fake = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(fake.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    try {
      await program.methods
        .setPaused(true)
        .accounts({ config: configPda, admin: fake.publicKey })
        .signers([fake])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("Unauthorized") || e.toString().includes("6004"));
    }
  });

  // ── Admin Withdrawal ────────────────────────────────────────

  it("admin withdraws USDT", async () => {
    const adminUsdt = await createAccount(
      provider.connection, (admin as any).payer, usdtMint, admin.publicKey
    );

    const treasuryBefore = await getAccount(provider.connection, treasuryUsdt);
    const withdrawAmount = 5_000_000;

    await program.methods
      .withdrawUsdt(new anchor.BN(withdrawAmount))
      .accounts({
        config: configPda,
        admin: admin.publicKey,
        treasuryUsdtAccount: treasuryUsdt,
        adminUsdtAccount: adminUsdt,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    const treasuryAfter = await getAccount(provider.connection, treasuryUsdt);
    assert.equal(Number(treasuryBefore.amount) - Number(treasuryAfter.amount), withdrawAmount);
  });

  it("non-admin cannot withdraw USDT", async () => {
    const fake = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(fake.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);
    const fakeUsdt = await createAccount(provider.connection, (admin as any).payer, usdtMint, fake.publicKey);

    try {
      await program.methods
        .withdrawUsdt(new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          admin: fake.publicKey,
          treasuryUsdtAccount: treasuryUsdt,
          adminUsdtAccount: fakeUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([fake])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("Unauthorized") || e.toString().includes("6004"));
    }
  });

  it("cannot withdraw to wrong treasury (not owned by PDA)", async () => {
    const adminUsdt = await createTokenAccountForPda(usdtMint, admin.publicKey);
    const fakeOwner = anchor.web3.Keypair.generate();
    const fakeTreasury = await createTokenAccountForPda(usdtMint, fakeOwner.publicKey);

    try {
      await program.methods
        .withdrawUsdt(new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          admin: admin.publicKey,
          treasuryUsdtAccount: fakeTreasury,
          adminUsdtAccount: adminUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      // Contract correctly rejects — error can be ConstraintRaw, simulation failure, or custom error
      // Contract correctly rejects — error comes as constraint violation or token program error
      const errStr = e.toString();
      assert.ok(
        errStr.includes("ConstraintRaw") ||
        errStr.includes("2003") ||
        errStr.includes("Simulation failed") ||
        errStr.includes("custom program error") ||
        errStr.includes("owner is not allowed") ||
        errStr.includes("Error processing"),
        `Unexpected error: ${errStr.slice(0, 300)}`
      );
    }
  });

  // ── SOL Withdrawal Rent Protection ──────────────────────────

  it("cannot withdraw SOL below rent exemption", async () => {
    const configLamports = await provider.connection.getBalance(configPda);

    try {
      await program.methods
        .withdrawSol(new anchor.BN(configLamports)) // Try to drain everything
        .accounts({
          config: configPda,
          admin: admin.publicKey,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(
        e.toString().includes("BelowRentExemption") ||
        e.toString().includes("6008") ||
        e.toString().includes("Overflow")
      );
    }
  });

  // ── Admin Transfer ──────────────────────────────────────────

  it("admin transfers role and transfers back", async () => {
    const newAdmin = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(newAdmin.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    await program.methods
      .setAdmin(newAdmin.publicKey)
      .accounts({ config: configPda, admin: admin.publicKey })
      .rpc();

    let config = await program.account.paymentConfig.fetch(configPda);
    assert.ok(config.admin.equals(newAdmin.publicKey));

    // Old admin can no longer admin
    try {
      await program.methods
        .setPaused(true)
        .accounts({ config: configPda, admin: admin.publicKey })
        .rpc();
      assert.fail("Old admin should be rejected");
    } catch (e) {
      assert.ok(e.toString().includes("Unauthorized"));
    }

    // Transfer back
    await program.methods
      .setAdmin(admin.publicKey)
      .accounts({ config: configPda, admin: newAdmin.publicKey })
      .signers([newAdmin])
      .rpc();

    config = await program.account.paymentConfig.fetch(configPda);
    assert.ok(config.admin.equals(admin.publicKey));
  });

  it("non-admin cannot transfer admin", async () => {
    const fake = anchor.web3.Keypair.generate();
    const sig = await provider.connection.requestAirdrop(fake.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    try {
      await program.methods
        .setAdmin(fake.publicKey)
        .accounts({ config: configPda, admin: fake.publicKey })
        .signers([fake])
        .rpc();
      assert.fail("Should have thrown");
    } catch (e) {
      assert.ok(e.toString().includes("Unauthorized"));
    }
  });

  // ── Treasury Update ─────────────────────────────────────────

  it("admin updates treasury", async () => {
    const newTreasury = anchor.web3.Keypair.generate();

    await program.methods
      .setTreasury(newTreasury.publicKey)
      .accounts({ config: configPda, admin: admin.publicKey })
      .rpc();

    const config = await program.account.paymentConfig.fetch(configPda);
    assert.ok(config.treasury.equals(newTreasury.publicKey));

    // Restore
    await program.methods
      .setTreasury(treasury.publicKey)
      .accounts({ config: configPda, admin: admin.publicKey })
      .rpc();
  });

  // ── Events ──────────────────────────────────────────────────

  it("emits PaymentReceived event with correct data", async () => {
    const amount = 2_000_000;
    let eventReceived = false;

    const listener = program.addEventListener("paymentReceived", (event) => {
      if (event.userId === "event-test") {
        assert.equal(event.usdtAmount.toNumber(), amount);
        assert.deepEqual(event.paymentMethod, { usdt: {} });
        assert.ok(event.timestamp > 0);
        assert.ok(event.paymentNumber.toNumber() > 0);
        eventReceived = true;
      }
    });

    await program.methods
      .payWithUsdt("event-test", new anchor.BN(amount))
      .accounts({
        config: configPda,
        payer: payer.publicKey,
        payerUsdtAccount: payerUsdt,
        treasuryUsdtAccount: treasuryUsdt,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([payer])
      .rpc();

    await new Promise((r) => setTimeout(r, 2000));
    program.removeEventListener(listener);
    assert.ok(eventReceived, "PaymentReceived event should have been emitted");
  });

  // ── Multiple Payments Stress ────────────────────────────────

  it("handles 10 rapid payments correctly", async () => {
    const configBefore = await program.account.paymentConfig.fetch(configPda);
    const countBefore = configBefore.totalPayments.toNumber();
    const usdtBefore = configBefore.totalUsdtReceived.toNumber();

    for (let i = 0; i < 10; i++) {
      await program.methods
        .payWithUsdt(`rapid-${i}`, new anchor.BN(1_000_000))
        .accounts({
          config: configPda,
          payer: payer.publicKey,
          payerUsdtAccount: payerUsdt,
          treasuryUsdtAccount: treasuryUsdt,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();
    }

    const configAfter = await program.account.paymentConfig.fetch(configPda);
    assert.equal(configAfter.totalPayments.toNumber(), countBefore + 10);
    assert.equal(configAfter.totalUsdtReceived.toNumber(), usdtBefore + 10_000_000);
  });
});
