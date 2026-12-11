import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  timestamp,
  integer,
  boolean,
  jsonb,
  date,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const taskPriority = pgEnum("task_priority", ["CRITICAL", "HIGH", "MEDIUM", "LOW"]);
export const taskStatus = pgEnum("task_status", ["PENDING", "IN_PROGRESS", "COMPLETED", "POSTPONED", "CANCELLED"]);
export const taskSource = pgEnum("task_source", ["MANUAL", "AI", "BRAIN_DUMP"]);
export const goalTimeframe = pgEnum("goal_timeframe", ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "LONG_TERM"]);
export const goalStatus = pgEnum("goal_status", ["ACTIVE", "AT_RISK", "COMPLETED", "ABANDONED"]);
export const habitFrequency = pgEnum("habit_frequency", ["DAILY", "WEEKLY"]);
export const focusMode = pgEnum("focus_mode", ["POMODORO", "CUSTOM"]);
export const scheduleBlockType = pgEnum("schedule_block_type", ["TASK", "BREAK", "PERSONAL"]);
export const reviewType = pgEnum("review_type", ["DAILY", "WEEKLY", "MONTHLY"]);
export const notificationType = pgEnum("notification_type", [
  "TASK_REMINDER",
  "DEADLINE",
  "OVERDUE",
  "DAILY_PLANNING",
  "WEEKLY_REVIEW",
  "HABIT_REMINDER",
  "MILESTONE",
]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name"),
  timezone: varchar("timezone", { length: 64 }).notNull().default("UTC"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const userPreferences = pgTable("user_preferences", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  workingHours: jsonb("working_hours").notNull().default({ start: "09:00", end: "18:00" }),
  focusPeriods: jsonb("focus_periods").notNull().default([]),
  notificationSettings: jsonb("notification_settings").notNull().default({ inApp: true, email: false, push: false }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: varchar("color", { length: 16 }).notNull().default("#6366f1"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("categories_user_idx").on(t.userId)]
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    deadline: timestamp("deadline"),
    status: taskStatus("status").notNull().default("PENDING"),
    priority: taskPriority("priority").notNull().default("MEDIUM"),
    progressPct: integer("progress_pct").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("projects_user_idx").on(t.userId)]
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    priority: taskPriority("priority").notNull().default("MEDIUM"),
    status: taskStatus("status").notNull().default("PENDING"),
    estimatedMinutes: integer("estimated_minutes"),
    actualMinutes: integer("actual_minutes"),
    deadline: timestamp("deadline"),
    scheduledAt: timestamp("scheduled_at"),
    source: taskSource("source").notNull().default("MANUAL"),
    dependsOnTaskId: uuid("depends_on_task_id"),
    postponedCount: integer("postponed_count").notNull().default(0),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("tasks_user_status_sched_idx").on(t.userId, t.status, t.scheduledAt),
    index("tasks_user_deadline_idx").on(t.userId, t.deadline),
  ]
);

export const subtasks = pgTable(
  "subtasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: taskStatus("status").notNull().default("PENDING"),
    estimatedMinutes: integer("estimated_minutes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("subtasks_task_idx").on(t.taskId)]
);

export const goals = pgTable(
  "goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    timeframe: goalTimeframe("timeframe").notNull(),
    targetDate: timestamp("target_date"),
    status: goalStatus("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("goals_user_idx").on(t.userId)]
);

export const goalMilestones = pgTable(
  "goal_milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    goalId: uuid("goal_id").notNull().references(() => goals.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    targetDate: timestamp("target_date"),
    status: taskStatus("status").notNull().default("PENDING"),
    progressPct: integer("progress_pct").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("goal_milestones_goal_idx").on(t.goalId)]
);

export const habits = pgTable(
  "habits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    frequency: habitFrequency("frequency").notNull().default("DAILY"),
    targetCount: integer("target_count").notNull().default(1),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("habits_user_idx").on(t.userId)]
);

export const habitLogs = pgTable(
  "habit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    habitId: uuid("habit_id").notNull().references(() => habits.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    completed: boolean("completed").notNull().default(true),
    note: text("note"),
  },
  (t) => [
    index("habit_logs_habit_date_idx").on(t.habitId, t.date),
    uniqueIndex("habit_logs_habit_date_unique").on(t.habitId, t.date),
  ]
);

export const focusSessions = pgTable(
  "focus_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at").notNull().defaultNow(),
    endedAt: timestamp("ended_at"),
    durationMinutes: integer("duration_minutes"),
    mode: focusMode("mode").notNull().default("POMODORO"),
  },
  (t) => [index("focus_sessions_user_idx").on(t.userId)]
);

export const dailySchedules = pgTable(
  "daily_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
  },
  (t) => [uniqueIndex("daily_schedules_user_date_unique").on(t.userId, t.date)]
);

export const scheduleBlocks = pgTable(
  "schedule_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dailyScheduleId: uuid("daily_schedule_id").notNull().references(() => dailySchedules.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    startTime: timestamp("start_time").notNull(),
    endTime: timestamp("end_time").notNull(),
    type: scheduleBlockType("type").notNull().default("TASK"),
  },
  (t) => [index("schedule_blocks_schedule_idx").on(t.dailyScheduleId)]
);

export const productivityReviews = pgTable(
  "productivity_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    type: reviewType("type").notNull(),
    summary: jsonb("summary").notNull(),
    userAnswers: jsonb("user_answers"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("productivity_reviews_user_type_date_idx").on(t.userId, t.type, t.date)]
);

export const aiRecommendations = pgTable(
  "ai_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    agentSource: text("agent_source").notNull(),
    message: text("message").notNull(),
    basis: jsonb("basis").notNull(),
    dismissedAt: timestamp("dismissed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_recommendations_user_idx").on(t.userId)]
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: notificationType("type").notNull(),
    payload: jsonb("payload").notNull(),
    readAt: timestamp("read_at"),
    scheduledFor: timestamp("scheduled_for").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_user_sched_idx").on(t.userId, t.scheduledFor)]
);

export const activityLogs = pgTable(
  "activity_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("activity_logs_user_created_idx").on(t.userId, t.createdAt)]
);

export const tasksRelations = relations(tasks, ({ many, one }) => ({
  subtasks: many(subtasks),
  project: one(projects, { fields: [tasks.projectId], references: [projects.id] }),
  category: one(categories, { fields: [tasks.categoryId], references: [categories.id] }),
}));

export const projectsRelations = relations(projects, ({ many }) => ({
  tasks: many(tasks),
  milestones: many(goalMilestones),
}));

export const goalsRelations = relations(goals, ({ many }) => ({
  milestones: many(goalMilestones),
}));
