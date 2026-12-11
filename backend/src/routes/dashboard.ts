import { Router } from "express";
import { and, eq, gte, lte, lt, or, notInArray, inArray, desc } from "drizzle-orm";
import { db } from "../db";
import { tasks, projects } from "../db/schema";
import { requireAuth } from "../middleware/auth";

const router = Router();
router.use(requireAuth);

router.get("/", async (req, res) => {
  const userId = req.session.userId!;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);

  const [todaysTasks, completedToday, pending, overdue, activeProjects] = await Promise.all([
    db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.userId, userId),
          or(and(gte(tasks.scheduledAt, start), lte(tasks.scheduledAt, end))!, and(gte(tasks.deadline, start), lte(tasks.deadline, end))!)!
        )
      ),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, userId), gte(tasks.completedAt, start), lte(tasks.completedAt, end))),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, userId), inArray(tasks.status, ["PENDING", "IN_PROGRESS"]))),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, userId), lt(tasks.deadline, new Date()), notInArray(tasks.status, ["COMPLETED", "CANCELLED"]))),
    db
      .select()
      .from(projects)
      .where(and(eq(projects.userId, userId), notInArray(projects.status, ["COMPLETED", "CANCELLED"])))
      .orderBy(desc(projects.updatedAt))
      .limit(5),
  ]);

  const todaysCount = todaysTasks.length;
  const todaysCompleted = todaysTasks.filter((t) => t.status === "COMPLETED").length;
  const dailyCompletionPct = todaysCount === 0 ? 0 : Math.round((todaysCompleted / todaysCount) * 100);

  const localDate = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;

  res.json({
    date: localDate,
    todaysTasks,
    completedToday: completedToday.length,
    pendingTasks: pending.length,
    overdueTasks: overdue.length,
    dailyCompletionPct,
    activeProjects,
  });
});

export default router;
