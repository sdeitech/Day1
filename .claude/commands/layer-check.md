---
description: Verify the three-layer architecture has not been violated
---

Check the layer discipline described in CLAUDE.md. The dependency arrow must
only point downward: intelligence → deterministic → execution.

Run these and report every violation with `file:line`:

Match **imports only** — these files discuss the rules in their header comments,
so a plain text search gives false positives.

```bash
# 1. Provider packages may be referenced ONLY in intelligence/model.ts
grep -rn "@langchain/\(anthropic\|google-genai\|groq\|ollama\)" src/ --include=*.ts \
  | grep -v "^src/agent/intelligence/model.ts:"

# 2. The deterministic layer must be pure — no model, no network, no clock
grep -rnE "makeModel|\.invoke\(|fetch\(|Date\.now\(" src/agent/deterministic/

# 3. Execution must not import the intelligence layer
grep -rnE "^\s*import .*intelligence/" src/agent/execution/

# 4. The prebuilt ToolNode must not be imported — it bypasses the guardrails
grep -rnE "^\s*import .*langgraph/prebuilt" src/
```

All four should print nothing. Any output is a violation.

Note `guardrails.ts` takes `now: Date = new Date()` as an injected default
parameter — that is deliberate and keeps the guards testable. A bare
`Date.now()` inside a guard body is not.

For each violation, say which rule it breaks and the smallest change that fixes
it. If all four are clean, say so in one line.
