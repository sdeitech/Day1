const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
    ...options,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? "Request failed");
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

export type Task = {
  id: string;
  title: string;
  description: string | null;
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "POSTPONED" | "CANCELLED";
  estimatedMinutes: number | null;
  deadline: string | null;
  scheduledAt: string | null;
  projectId?: string | null;
  project?: { id: string; name: string } | null;
};

export type Project = {
  id: string;
  name: string;
  description: string | null;
  deadline: string | null;
  status: string;
  priority: string;
  progressPct: number;
  taskCount?: number;
};

export type DashboardData = {
  date: string;
  todaysTasks: Task[];
  completedToday: number;
  pendingTasks: number;
  overdueTasks: number;
  dailyCompletionPct: number;
  activeProjects: Project[];
};
