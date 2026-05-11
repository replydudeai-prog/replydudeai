import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { personas } from "../db.js";

export const personasRouter = Router();
personasRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

// GET /api/personas  — list all personas for current user
personasRouter.get("/", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const list = await personas().find({ userId }).sort({ createdAt: 1 }).toArray();
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/personas  — create
personasRouter.post("/", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { name, text } = req.body as { name?: string; text?: string };
    if (!name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    if (!text?.trim()) { res.status(400).json({ error: "text is required" }); return; }

    const _id = new ObjectId().toHexString();
    await personas().insertOne({ _id, userId, name: name.trim(), text: text.trim(), createdAt: new Date() });
    res.status(201).json({ _id });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/personas/:id  — update
personasRouter.put("/:id", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { id } = req.params;
    const { name, text } = req.body as { name?: string; text?: string };
    if (!name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    if (!text?.trim()) { res.status(400).json({ error: "text is required" }); return; }

    const result = await personas().updateOne(
      { _id: id, userId },
      { $set: { name: name.trim(), text: text.trim() } },
    );
    if (result.matchedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/personas/:id
personasRouter.delete("/:id", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { id } = req.params;
    const result = await personas().deleteOne({ _id: id, userId });
    if (result.deletedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
