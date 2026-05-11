import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { ethers } from "ethers";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { users, walletChallenges } from "../db.js";

export const walletAuthRouter = Router();

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Full wallet address is used as user ID for uniqueness

// POST /api/wallet/challenge — generate a new signing challenge
walletAuthRouter.post("/challenge", async (_req: Request, res: Response) => {
  try {
    const sessionId = crypto.randomUUID();
    const nonce = crypto.randomBytes(32).toString("hex");
    const challenge = `ReplyDude login\nNonce: ${nonce}\nTimestamp: ${new Date().toISOString()}`;

    await walletChallenges().insertOne({
      _id: sessionId,
      challenge,
      status: "pending",
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
    });

    const backendUrl = process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 3456}`;
    const url = `${backendUrl}/wallet/sign.html?s=${sessionId}`;

    res.json({ sessionId, url });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/wallet/challenge-info — get challenge text for a session
walletAuthRouter.get("/challenge-info", async (req: Request, res: Response) => {
  try {
    const sessionId = req.query.s as string;
    if (!sessionId) { res.status(400).json({ error: "Missing session id" }); return; }

    const doc = await walletChallenges().findOne({ _id: sessionId });
    if (!doc) { res.status(404).json({ error: "Challenge not found or expired" }); return; }
    if (doc.status !== "pending") { res.status(410).json({ error: "Challenge already used" }); return; }

    res.json({ challenge: doc.challenge, status: doc.status });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/wallet/verify — verify a signed challenge
walletAuthRouter.post("/verify", async (req: Request, res: Response) => {
  try {
    const { sessionId, address, signature, chain, mode } = req.body as {
      sessionId?: string; address?: string; signature?: string; chain?: "evm" | "solana"; mode?: "login" | "link";
    };
    if (!sessionId || !address || !signature || !chain) {
      res.status(400).json({ error: "sessionId, address, signature, and chain required" });
      return;
    }

    const doc = await walletChallenges().findOne({ _id: sessionId });
    if (!doc) { res.status(404).json({ error: "Challenge not found or expired" }); return; }
    if (doc.status !== "pending") { res.status(410).json({ error: "Challenge already used" }); return; }

    // Verify signature
    let verified = false;
    const normalizedAddress = chain === "evm" ? address.toLowerCase() : address;

    if (chain === "evm") {
      try {
        const recovered = ethers.verifyMessage(doc.challenge, signature);
        verified = recovered.toLowerCase() === normalizedAddress;
      } catch { verified = false; }
    } else if (chain === "solana") {
      try {
        const messageBytes = new TextEncoder().encode(doc.challenge);
        const signatureBytes = bs58.decode(signature);
        const publicKeyBytes = bs58.decode(address);
        verified = nacl.sign.detached.verify(messageBytes, signatureBytes, publicKeyBytes);
      } catch { verified = false; }
    }

    if (!verified) {
      res.status(401).json({ error: "Invalid signature" });
      return;
    }

    // Find user by wallet address
    let user = await users().findOne({ "wallets.address": normalizedAddress });

    if (mode === "link") {
      // Link mode: just verify signature, don't create user or issue token
      await walletChallenges().updateOne({ _id: sessionId }, {
        $set: { status: "completed" as const, walletAddress: normalizedAddress, chain },
      });
      res.json({ ok: true });
      return;
    }

    // Login mode: find or create user
    if (!user) {
      const finalId = normalizedAddress;
      await users().insertOne({
        _id: finalId,
        isAdmin: false,
        balance: 0,
        wallets: [{ address: normalizedAddress, chain }],
        aiProvider: (process.env.DEFAULT_AI_PROVIDER as any) ?? "xai",
        aiApiKey: process.env.DEFAULT_XAI_API_KEY ?? "",
        geminiApiKey: process.env.DEFAULT_GEMINI_API_KEY ?? "",
        analysisApiKey: process.env.DEFAULT_ANTHROPIC_API_KEY ?? "",
        aiModel: process.env.DEFAULT_AI_MODEL ?? "grok-4-1-fast-reasoning",
        aiTemperature: 0.8,
        aiMaxOutputTokens: 120,
        creditMarkup: 20,
        headlessMode: true,
        createdAt: new Date(),
      } as any);
      user = await users().findOne({ _id: finalId });
    }

    if (!user) { res.status(500).json({ error: "Failed to create user" }); return; }

    const secret = process.env.JWT_SECRET;
    if (!secret) { res.status(500).json({ error: "JWT_SECRET not configured" }); return; }

    const token = jwt.sign({ sub: user._id }, secret, { expiresIn: "30d" });

    await walletChallenges().updateOne({ _id: sessionId }, {
      $set: { status: "completed" as const, token, userId: user._id, walletAddress: normalizedAddress, chain },
    });

    res.json({ ok: true });
  } catch (err) {
    console.error("[wallet-auth] verify error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/wallet/status — poll for challenge completion
walletAuthRouter.get("/status", async (req: Request, res: Response) => {
  try {
    const sessionId = req.query.s as string;
    if (!sessionId) { res.status(400).json({ error: "Missing session id" }); return; }

    const doc = await walletChallenges().findOne({ _id: sessionId });
    if (!doc) { res.json({ status: "expired" }); return; }

    if (doc.status === "completed") {
      res.json({ status: "completed", token: doc.token, userId: doc.userId });
    } else {
      res.json({ status: doc.status });
    }
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
