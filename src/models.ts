/**
 * Lists the model ids your key can actually use.   npm run models
 *
 * Provider catalogues change constantly — models get renamed and retired. Rather
 * than trusting a hardcoded default, ask the provider.
 */

import "dotenv/config";
import { PROVIDERS, resolveModelId, resolveProvider, type Provider } from "./agent/intelligence/model.js";

const dim = (s: string) => `\u001b[2m${s}\u001b[0m`;
const bold = (s: string) => `\u001b[1m${s}\u001b[0m`;
const green = (s: string) => `\u001b[32m${s}\u001b[0m`;

async function fetchModels(provider: Provider): Promise<string[]> {
  const key = PROVIDERS[provider].keyEnv ? process.env[PROVIDERS[provider].keyEnv!] : undefined;

  switch (provider) {
    case "anthropic": {
      const res = await fetch("https://api.anthropic.com/v1/models?limit=100", {
        headers: { "x-api-key": key ?? "", "anthropic-version": "2023-06-01" },
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      return ((await res.json()) as any).data.map((m: any) => m.id);
    }
    case "google": {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(key ?? "")}`,
      );
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      return ((await res.json()) as any).models
        .filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m: any) => String(m.name).replace(/^models\//, ""));
    }
    case "groq": {
      const res = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${key ?? ""}` },
      });
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
      return ((await res.json()) as any).data.map((m: any) => m.id);
    }
    case "ollama": {
      const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) throw new Error(`${res.status} — is ollama running?`);
      return ((await res.json()) as any).models.map((m: any) => m.name);
    }
  }
}

const provider = resolveProvider();
const info = PROVIDERS[provider];
const current = resolveModelId(provider);

console.log(bold(`\n  ${info.label}`) + dim(`   (AGENT_PROVIDER=${provider})`));

if (info.keyEnv && !process.env[info.keyEnv]) {
  console.error(dim(`\n  ${info.keyEnv} is not set. Get a key: ${info.signup}\n`));
  process.exit(1);
}

try {
  const models = await fetchModels(provider);
  console.log(dim(`  ${models.length} model(s) available to your key\n`));
  for (const id of models.sort()) {
    const mark = id === current ? green(" ← AGENT_MODEL (current)") : "";
    console.log(`    ${id}${mark}`);
  }
  if (!models.includes(current)) {
    console.log(
      `\n  ${dim("note:")} your configured model ${bold(current)} is NOT in this list.\n` +
        `  ${dim("Set a working one in .env:")}  AGENT_MODEL=${models[0] ?? "<id>"}\n`,
    );
  } else {
    console.log(dim(`\n  current: ${current}\n`));
  }
} catch (error) {
  console.error(`\n  Could not list models: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
