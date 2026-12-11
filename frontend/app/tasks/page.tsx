"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { api, ApiError, Task } from "@/lib/api";

const PRIORITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;

export default function TasksPage() {
  const router = useRouter();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<(typeof PRIORITIES)[number]>("MEDIUM");
  const [deadline, setDeadline] = useState("");
  const [error, setError] = useState<string | null>(null);

  function load() {
    api
      .get<Task[]>("/api/tasks")
      .then(setTasks)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.push("/login");
      });
  }

  useEffect(load, [router]);

  async function addTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    try {
      await api.post("/api/tasks", {
        title,
        priority,
        ...(deadline ? { deadline: new Date(deadline).toISOString() } : {}),
      });
      setTitle("");
      setDeadline("");
      load();
    } catch {
      setError("Could not create task.");
    }
  }

  async function complete(id: string) {
    await api.post(`/api/tasks/${id}/complete`);
    load();
  }

  async function remove(id: string) {
    await api.delete(`/api/tasks/${id}`);
    load();
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold text-slate-900 mb-6">My Tasks</h1>

      <form onSubmit={addTask} className="flex flex-wrap gap-2 mb-6 bg-white border border-slate-200 rounded-xl p-4">
        <input
          placeholder="e.g. Fix the pending bugs in the CMS project"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="flex-1 min-w-[200px] rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as any)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        >
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        <input
          type="date"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-md bg-brand-600 text-white px-4 py-2 text-sm font-medium hover:bg-brand-700">
          Add task
        </button>
      </form>
      {error && <p className="text-sm text-red-600 mb-4">{error}</p>}

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {!tasks ? (
          <p className="p-4 text-sm text-slate-500">Loading...</p>
        ) : tasks.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No tasks yet — add one above.</p>
        ) : (
          tasks.map((t) => (
            <div key={t.id} className="flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={t.status === "COMPLETED"}
                  onChange={() => t.status !== "COMPLETED" && complete(t.id)}
                  className="h-4 w-4"
                />
                <div>
                  <p className={`text-sm ${t.status === "COMPLETED" ? "line-through text-slate-400" : "text-slate-800"}`}>
                    {t.title}
                  </p>
                  <p className="text-xs text-slate-400">
                    {t.priority}
                    {t.deadline ? ` · due ${new Date(t.deadline).toLocaleDateString()}` : ""}
                    {t.project ? ` · ${t.project.name}` : ""}
                  </p>
                </div>
              </div>
              <button onClick={() => remove(t.id)} className="text-xs text-slate-400 hover:text-red-600">
                Delete
              </button>
            </div>
          ))
        )}
      </div>
    </AppShell>
  );
}
