/** Live events streamed by POST /api/chat while the agent works (server-sent events). */
export type AgentEvent =
  | { type: 'tool'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_done'; id: string; name: string; ok: boolean; result: string }
  | { type: 'thinking'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'ask'; id: string; question: string }
  | { type: 'confirm'; id: string; summary: string; tool: string; input: unknown }
  | { type: 'reply'; text: string; ms: number }
  | { type: 'error'; message: string };
