import { Router } from "express";
import { z } from "zod";
import { and, eq, desc, count } from "drizzle-orm";
import { db } from "../db";
import { projects, tasks, goalMilestones } from "../db/schema";
import { requireAuth } from "../middleware/auth";

const router = Router();
router.use(requireAuth);

router.get("/", async (req, res) => {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      deadline: projects.deadline,
      status: projects.status,
      priority: projects.priority,
      progressPct: projects.progressPct,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
      taskCount: count(tasks.id),
    })
    .from(projects)
    .leftJoin(tasks, eq(tasks.projectId, projects.id))
    .where(eq(projects.userId, req.session.userId!))
    .groupBy(projects.id)
    .orderBy(desc(projects.createdAt));
  res.json(rows);
});

router.get("/:id", async (req, res) => {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, req.params.id), eq(projects.userId, req.session.userId!)))
    .limit(1);
  if (!project) return res.status(404).json({ error: "Not found" });

  const [projectTasks, milestones] = await Promise.all([
    db.select().from(tasks).where(eq(tasks.projectId, project.id)),
    db.select().from(goalMilestones).where(eq(goalMilestones.projectId, project.id)),
  ]);
  res.json({ ...project, tasks: projectTasks, milestones });
});

const createSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  deadline: z.string().datetime().optional(),
  priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]).optional(),
});

router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { deadline, ...rest } = parsed.data;
  const [project] = await db
    .insert(projects)
    .values({ ...rest, deadline: deadline ? new Date(deadline) : null, userId: req.session.userId! })
    .returning();
  res.status(201).json(project);
});

router.put("/:id", async (req, res) => {
  const parsed = createSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { deadline, ...rest } = parsed.data;
  const result = await db
    .update(projects)
    .set({ ...rest, ...(deadline ? { deadline: new Date(deadline) } : {}), updatedAt: new Date() })
    .where(and(eq(projects.id, req.params.id), eq(projects.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
});

router.delete("/:id", async (req, res) => {
  const result = await db
    .delete(projects)
    .where(and(eq(projects.id, req.params.id), eq(projects.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

export default router;
