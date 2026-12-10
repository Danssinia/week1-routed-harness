// Engine selection: ONE config value, the env var ROUTER_ENGINE (rules | llm; "groq" is an alias of llm). Not part of the policy, so swapping
// engines never changes policy.yaml.
import type { Engine } from "../types.ts";
import { rulesEngine } from "./rules.ts";
import { makeLlmEngine } from "./llm.ts";

export const ENGINE_NAMES = ["rules", "llm", "groq"] as const;

export function makeEngine(name = process.env.ROUTER_ENGINE ?? "rules"): Engine & { lastFallback?: string | null } {
  if (name === "rules") return rulesEngine;
  if (name === "llm" || name === "groq") return makeLlmEngine();
  throw new Error(`ROUTER_ENGINE must be one of ${ENGINE_NAMES.join(", ")}, got ${JSON.stringify(name)}`);
}
