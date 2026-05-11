import type { Request, Response, NextFunction } from "express";
import { users } from "../db.js";
import type { AuthRequest } from "./requireAuth.js";

export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const userId = (req as AuthRequest).userId;
  try {
    const user = await users().findOne({ _id: userId });
    if (!user?.isAdmin) {
      res.status(403).json({ error: "Forbidden — admin only" });
      return;
    }
    next();
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
}
