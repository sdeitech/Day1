import { Router } from "express";
import { z } from "zod";
import { and, eq, lt, gte, lte, or, notInArray, asc } from "drizzle-orm";
import { db } from "../db";
import { tasks, subtasks, projects, categories } from "../db/schema";
import { requireAuth } from "../middleware/auth";
import { logActivity } from "../lib/activityLog";

const router = Router();
router.use(requireAuth);

router.get("/", async (req, res) => {
  const { status, projectId, scope } = req.query as Record<string, string | undefined>;
  const userId = req.session.userId!;

  const conditions = [eq(tasks.userId, userId)];
  if (status) conditions.push(eq(tasks.status, status as any));
  if (projectId) conditions.push(eq(tasks.projectId, projectId));

  if (scope === "today") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    conditions.push(
      or(
        and(gte(tasks.scheduledAt, start), lte(tasks.scheduledAt, end))!,
        and(gte(tasks.deadline, start), lte(tasks.deadline, end))!
      )!
    );
  } else if (scope === "overdue") {
    conditions.push(lt(tasks.deadline, new Date()));
    conditions.push(notInArray(tasks.status, ["COMPLETED", "CANCELLED"]));
  }

  const rows = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      description: tasks.description,
      priority: tasks.priority,
      status: tasks.status,
      estimatedMinutes: tasks.estimatedMinutes,
      actualMinutes: tasks.actualMinutes,
      deadline: tasks.deadline,
      scheduledAt: tasks.scheduledAt,
      source: tasks.source,
      postponedCount: tasks.postponedCount,
      completedAt: tasks.completedAt,
      createdAt: tasks.createdAt,
      project: { id: projects.id, name: projects.name },
      category: categories,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(categories, eq(tasks.categoryId, categories.id))
    .where(and(...conditions))
    .orderBy(asc(tasks.priority), asc(tasks.deadline));

  const taskIds = rows.map((r) => r.id);
  const allSubtasks = taskIds.length
    ? await db.select().from(subtasks).where(
        or(...taskIds.map((id) => eq(subtasks.taskId, id)))!
      )
    : [];

  const withSubtasks = rows.map((r) => ({
    ...r,
    subtasks: allSubtasks.filter((s) => s.taskId === r.id),
  }));

  res.json(withSubtasks);
});

const createSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]).optional(),
  estimatedMinutes: z.number().int().positive().optional(),
  deadline: z.string().datetime().optional(),
  scheduledAt: z.string().datetime().optional(),
  projectId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  dependsOnTaskId: z.string().uuid().optional(),
  source: z.enum(["MANUAL", "AI", "BRAIN_DUMP"]).optional(),
});

function toDates(data: Record<string, any>): any {
  const { deadline, scheduledAt, ...rest } = data;
  const out: Record<string, any> = { ...rest };
  if (deadline) out.deadline = new Date(deadline);
  if (scheduledAt) out.scheduledAt = new Date(scheduledAt);
  return out;
}

router.post("/", async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const [task] = await db
    .insert(tasks)
    .values({ ...toDates(parsed.data), userId: req.session.userId! })
    .returning();
  await logActivity(req.session.userId!, "Task", task.id, "created");
  res.status(201).json(task);
});

router.put("/:id", async (req, res) => {
  const parsed = createSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const result = await db
    .update(tasks)
    .set({ ...toDates(parsed.data), updatedAt: new Date() })
    .where(and(eq(tasks.id, req.params.id), eq(tasks.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  await logActivity(req.session.userId!, "Task", req.params.id, "updated", req.body);
  res.json({ ok: true });
});

router.post("/:id/complete", async (req, res) => {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, req.params.id), eq(tasks.userId, req.session.userId!)))
    .limit(1);
  if (!task) return res.status(404).json({ error: "Not found" });

  const actualMinutes = task.scheduledAt
    ? Math.max(1, Math.round((Date.now() - task.scheduledAt.getTime()) / 60000))
    : task.actualMinutes ?? undefined;

  const [updated] = await db
    .update(tasks)
    .set({ status: "COMPLETED", completedAt: new Date(), actualMinutes, updatedAt: new Date() })
    .where(eq(tasks.id, task.id))
    .returning();
  await logActivity(req.session.userId!, "Task", task.id, "completed");
  res.json(updated);
});

router.post("/:id/postpone", async (req, res) => {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, req.params.id), eq(tasks.userId, req.session.userId!)))
    .limit(1);
  if (!task) return res.status(404).json({ error: "Not found" });
  const { newDeadline } = req.body as { newDeadline?: string };
  const [updated] = await db
    .update(tasks)
    .set({
      status: "POSTPONED",
      postponedCount: task.postponedCount + 1,
      updatedAt: new Date(),
      ...(newDeadline ? { deadline: new Date(newDeadline) } : {}),
    })
    .where(eq(tasks.id, task.id))
    .returning();
  await logActivity(req.session.userId!, "Task", task.id, "postponed");
  res.json(updated);
});

router.delete("/:id", async (req, res) => {
  const result = await db
    .delete(tasks)
    .where(and(eq(tasks.id, req.params.id), eq(tasks.userId, req.session.userId!)))
    .returning();
  if (result.length === 0) return res.status(404).json({ error: "Not found" });
  res.status(204).send();
});

// Subtasks
router.post("/:id/subtasks", async (req, res) => {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, req.params.id), eq(tasks.userId, req.session.userId!)))
    .limit(1);
  if (!task) return res.status(404).json({ error: "Not found" });
  const schema = z.object({ title: z.string().min(1), estimatedMinutes: z.number().int().positive().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const [subtask] = await db.insert(subtasks).values({ ...parsed.data, taskId: task.id }).returning();
  res.status(201).json(subtask);
});

router.put("/subtasks/:subtaskId", async (req, res) => {
  const schema = z.object({
    title: z.string().optional(),
    status: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED", "POSTPONED", "CANCELLED"]).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const [subtask] = await db.select().from(subtasks).where(eq(subtasks.id, req.params.subtaskId)).limit(1);
  if (!subtask) return res.status(404).json({ error: "Not found" });
  const [task] = await db.select().from(tasks).where(eq(tasks.id, subtask.taskId)).limit(1);
  if (!task || task.userId !== req.session.userId) return res.status(404).json({ error: "Not found" });

  const [updated] = await db.update(subtasks).set(parsed.data).where(eq(subtasks.id, req.params.subtaskId)).returning();
  res.json(updated);
});

export default router;
