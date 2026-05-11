import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { users } from "../db.js";

export const authRouter = Router();

// GET /api/auth/setup-status — public, no auth required
// Returns { needsSetup: true } when no admin user exists yet.
authRouter.get("/setup-status", async (_req, res) => {
  try {
    const admin = await users().findOne({ isAdmin: true });
    res.json({ needsSetup: !admin });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/auth/setup — public, works ONLY when no admin exists
// Creates the first super-admin account. Subsequent calls return 403.
authRouter.post("/setup", async (req, res) => {
  try {
    const admin = await users().findOne({ isAdmin: true });
    if (admin) {
      res.status(403).json({ error: "Setup already completed" });
      return;
    }

    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password) {
      res.status(400).json({ error: "username and password required" });
      return;
    }

    const existing = await users().findOne({ _id: username });
    if (existing) {
      res.status(409).json({ error: "Username already exists" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await users().insertOne({ _id: username, passwordHash, isAdmin: true, createdAt: new Date() });
    res.status(201).json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/auth/register — public, creates a new user account
authRouter.post("/register", async (req, res) => {
  try {
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password) {
      res.status(400).json({ error: "Username and password required" });
      return;
    }
    if (username.length < 3 || username.length > 30) {
      res.status(400).json({ error: "Username must be 3-30 characters" });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 characters" });
      return;
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      res.status(400).json({ error: "Username can only contain letters, numbers, _ and -" });
      return;
    }

    const existing = await users().findOne({ _id: username });
    if (existing) {
      res.status(409).json({ error: "Username already taken" });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await users().insertOne({
      _id: username,
      passwordHash,
      isAdmin: false,
      balance: 0,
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
    });

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.status(500).json({ error: "JWT_SECRET not configured on server" });
      return;
    }

    const token = jwt.sign({ sub: username }, secret, { expiresIn: "7d" });
    res.status(201).json({ ok: true, token, userId: username });
  } catch (err) {
    console.error("[auth] register error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/auth/login
authRouter.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password) {
      res.status(400).json({ error: "username and password required" });
      return;
    }

    const user = await users().findOne({ _id: username });
    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ error: "Invalid username or password" });
      return;
    }

    if (user.expiresAt && new Date() > user.expiresAt) {
      res.status(403).json({ error: "Account access has expired" });
      return;
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.status(500).json({ error: "JWT_SECRET not configured on server" });
      return;
    }

    const token = jwt.sign({ sub: username }, secret, { expiresIn: "7d" });
    res.json({ ok: true, token, userId: username });
  } catch (err) {
    console.error("[auth] login error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
