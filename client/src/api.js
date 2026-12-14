async function request(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { data });
  return data;
}

export const api = {
  health: () => request("/api/health"),
  transcripts: () => request("/api/transcripts"),
  extract: (body) => request("/api/extract", { method: "POST", body }),
  validate: (body) => request("/api/validate", { method: "POST", body }),
  save: (body) => request("/api/records", { method: "POST", body }),
  records: () => request("/api/records"),
};
