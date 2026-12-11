import { Router } from "express";
import { z } from "zod";
import { and, eq, asc } from "drizzle-orm";
import { db } from "../db";
import { categories } from "../db/schema";
import { requireAuth } from "../middleware/auth";

const router = Router();
router.use(requireAuth);

router.get("/", async (req, res) => {
  const rows = await db
    .select()
    .from(categories)
    .where(eq(categories.userId, req.session.userId!))
    .orderBy(asc(categories.createdAt));
  res.json(rows);
});

const createSchema = z.object({
  name: z.string().min(1),
  color: z.string().optional(),
});

router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const [category] = await db
    .insert(categories)
    .values({ ...parsed.data, userId: req.session.userId! })
    .returning();
  res.status(201).json(category);
});

router.put("/:id", async (req, res) => {
  const parsed = createSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const result = await db
    .update(categories)
    .set(parsed.data)
    .where(and(eq(categories.id, req.params.id), eq(categories.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
});

router.delete("/:id", async (req, res) => {
  const result = await db
    .delete(categories)
    .where(and(eq(categories.id, req.params.id), eq(categories.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

export default router;
