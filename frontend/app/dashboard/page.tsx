"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { api, ApiError, DashboardData } from "@/lib/api";

function StatCard({ label, value, accent }: { label: string; value: string | number; accent?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <p className="text-sm text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${accent ?? "text-slate-900"}`}>{value}</p>
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<DashboardData>("/api/dashboard")
      .then(setData)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          router.push("/login");
        } else {
          setError("Could not load dashboard data.");
        }
      });
  }, [router]);

  if (error) return <AppShell><p className="text-red-600">{error}</p></AppShell>;
  if (!data) return <AppShell><p className="text-slate-500">Loading...</p></AppShell>;

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold text-slate-900 mb-1">Dashboard</h1>
      <p className="text-sm text-slate-500 mb-6">{data.date}</p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <StatCard label="Today's tasks" value={data.todaysTasks.length} />
        <StatCard label="Completed today" value={data.completedToday} accent="text-emerald-600" />
        <StatCard label="Pending" value={data.pendingTasks} />
        <StatCard label="Overdue" value={data.overdueTasks} accent={data.overdueTasks > 0 ? "text-red-600" : undefined} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-medium text-slate-900 mb-3">Today</h2>
          {data.todaysTasks.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing scheduled or due today.</p>
          ) : (
            <ul className="space-y-2">
              {data.todaysTasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between text-sm">
                  <span className={t.status === "COMPLETED" ? "line-through text-slate-400" : "text-slate-800"}>
                    {t.title}
                  </span>
                  <span className="text-xs rounded-full bg-slate-100 px-2 py-0.5 text-slate-500">{t.priority}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-medium text-slate-900 mb-3">Active projects</h2>
          {data.activeProjects.length === 0 ? (
            <p className="text-sm text-slate-500">No active projects yet.</p>
          ) : (
            <ul className="space-y-2">
              {data.activeProjects.map((p) => (
                <li key={p.id} className="text-sm text-slate-800">{p.name}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </AppShell>
  );
}
