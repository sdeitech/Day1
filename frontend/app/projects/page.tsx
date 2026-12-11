"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { api, ApiError, Project } from "@/lib/api";

export default function ProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [name, setName] = useState("");

  function load() {
    api
      .get<Project[]>("/api/projects")
      .then(setProjects)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.push("/login");
      });
  }

  useEffect(load, [router]);

  async function addProject(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await api.post("/api/projects", { name });
    setName("");
    load();
  }

  async function remove(id: string) {
    await api.delete(`/api/projects/${id}`);
    load();
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold text-slate-900 mb-6">Projects</h1>

      <form onSubmit={addProject} className="flex gap-2 mb-6 bg-white border border-slate-200 rounded-xl p-4">
        <input
          placeholder="New project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-md bg-brand-600 text-white px-4 py-2 text-sm font-medium hover:bg-brand-700">
          Add project
        </button>
      </form>

      <div className="grid gap-4 md:grid-cols-2">
        {!projects ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : projects.length === 0 ? (
          <p className="text-sm text-slate-500">No projects yet.</p>
        ) : (
          projects.map((p) => (
            <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-slate-900">{p.name}</h3>
                <button onClick={() => remove(p.id)} className="text-xs text-slate-400 hover:text-red-600">
                  Delete
                </button>
              </div>
              <p className="text-xs text-slate-400 mt-1">{p.taskCount ?? 0} tasks · {p.status}</p>
            </div>
          ))
        )}
      </div>
    </AppShell>
  );
}
