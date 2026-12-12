// Policy loading and validation. The policy file is plugin/routed/policy.yaml; POLICY.md explains it.
// YAML is parsed with the `yaml` package that Pi itself depends on (yaml@2.9.0 in Pi 1.7.0), loaded from
// Pi's own install, so the plugin adds no third-party dependency.
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// cache_write: price of input tokens written into the provider's prompt cache (R-ECON). For implicit caching on Gemini
// and on NVIDIA's borrowed Fireworks prices it equals the input price (no write surcharge; sources in policy.yaml).
export type Price = { input: number; cached_input: number; cache_write: number; output: number };
export type ModelKey = string; // "A" | "M" | "B" in the shipped policy
export type ModelSpec = {
  key: ModelKey;
  provider: string; // Pi provider id, e.g. "nvidia", "google"
  id: string; // Pi model id within that provider
  ref: string; // "provider/id", used in decisions and traces
  role: string;
  list_price: Price;
  list_price_source: string;
  paid_price: Price;
  effort_applies: boolean;
  cache_ttl_s: number;
  min_interval_s: number;
  tpm_limit: number | null;
  rejects_foreign_tool_history: boolean; // R-COMPAT
  cache_block_tokens: number | null; // R-ECON: providers cache whole blocks of this many tokens (null: not block-aligned)
};
export type Rung = { rung: string; model: ModelKey; effort: string };
export type Floor = { name: string; paths: string[]; min_tier: string; sticky: boolean };
export type Policy = {
  version: string;
  models: Record<ModelKey, ModelSpec>;
  ladder: Rung[];
  tiers: Record<string, string>;
  start_rung: string;
  cost_ceiling_usd_per_task: number;
  latency: { target_s: number; slow_calls_in_a_row: number };
  floors: Floor[];
  step_up: {
    failed_after_edit: { consecutive: number };
    same_file_edits: { count: number };
    no_progress: { turns: number };
  };
  step_down: { good_turns: number; cold_good_turns: number };
  no_switch: {
    during_tool_run: boolean;
    on_retry: boolean;
    warm_cache_unless_pays: boolean;
    exempt_from_warm_cache: string[];
    min_calls_between_switches: number;
  };
  economics: { payback_horizon_calls: number };
  subtasks: { rung: string; tools: string[]; timeout_s: number };
  engines: {
    llm: {
      provider: string;
      model: string;
      fallback_model: string | null;
      endpoint: string;
      api_key_env: string;
      timeout_ms: number;
      consult: "decision_points" | "every_call";
      near_margin: number;
      every_n_calls: number;
    };
  };
  source_path?: string;
};

const EFFORTS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const PI_PACKAGE = "@earendil-works/pi-coding-agent";

/** Find the directory of Pi's own package, to borrow its `yaml` dependency. */
function piPackageDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.PI_PACKAGE_DIR) dirs.push(process.env.PI_PACKAGE_DIR);
  // Running inside pi: argv[1] is .../pi-coding-agent/dist/cli.js (via the bin symlink).
  try {
    let d = dirname(realpathSync(process.argv[1] ?? ""));
    for (let i = 0; i < 6; i++) {
      if (existsSync(join(d, "package.json")) && readFileSync(join(d, "package.json"), "utf8").includes(`"name": "${PI_PACKAGE}"`)) {
        dirs.push(d);
        break;
      }
      d = dirname(d);
    }
  } catch { /* not running under pi */ }
  // Global npm prefix next to the running node (works for /usr/local and for nvm installs).
  dirs.push(join(dirname(process.execPath), "..", "lib", "node_modules", PI_PACKAGE));
  return dirs;
}

export function loadYamlModule(): { parse: (s: string) => unknown } {
  const errors: string[] = [];
  for (const dir of piPackageDirs()) {
    try {
      return createRequire(join(dir, "package.json"))("yaml");
    } catch (e) {
      errors.push(`${dir}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  throw new Error(`policy: cannot load the 'yaml' package from Pi's install (${errors.join("; ")})`);
}

/** Version of the Pi package this process runs (recorded in every trace), or null if not found. */
export function piVersion(): string | null {
  for (const dir of piPackageDirs()) {
    try {
      const j = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (j.name === PI_PACKAGE) return String(j.version);
    } catch { /* try next */ }
  }
  return null;
}

export function defaultPolicyPath(): string {
  if (process.env.ROUTER_POLICY) return process.env.ROUTER_POLICY;
  return join(dirname(new URL(import.meta.url).pathname), "..", "policy.yaml");
}

export function loadPolicy(path = defaultPolicyPath()): Policy {
  const text = readFileSync(path, "utf8");
  const raw = loadYamlModule().parse(text);
  const policy = validatePolicy(raw);
  policy.source_path = path;
  return policy;
}

function fail(msg: string): never {
  throw new Error(`policy: ${msg}`);
}
function num(v: unknown, where: string, min = 0): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min) fail(`${where} must be a number >= ${min}, got ${JSON.stringify(v)}`);
  return v;
}
function str(v: unknown, where: string): string {
  if (typeof v !== "string" || v.length === 0) fail(`${where} must be a non-empty string`);
  return v;
}
function bool(v: unknown, where: string): boolean {
  if (typeof v !== "boolean") fail(`${where} must be true or false`);
  return v;
}
function obj(v: unknown, where: string): Record<string, any> {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(`${where} must be a mapping`);
  return v as Record<string, any>;
}
function price(v: unknown, where: string): Price {
  const p = obj(v, where);
  return {
    input: num(p.input, `${where}.input`),
    cached_input: num(p.cached_input, `${where}.cached_input`),
    cache_write: num(p.cache_write, `${where}.cache_write`),
    output: num(p.output, `${where}.output`),
  };
}

/** Validate a parsed policy document. Throws with a readable message on the first problem. */
export function validatePolicy(raw: unknown): Policy {
  const r = obj(raw, "document");
  const version = str(r.version, "version");
  if (!/^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/.test(version)) fail(`version must look like 1.2.3 (optionally 1.2.3-tag), got ${version}`);

  const models: Record<string, ModelSpec> = {};
  for (const [key, mv] of Object.entries(obj(r.models, "models"))) {
    const m = obj(mv, `models.${key}`);
    const provider = str(m.provider, `models.${key}.provider`);
    const id = str(m.id, `models.${key}.id`);
    models[key] = {
      key,
      provider,
      id,
      ref: `${provider}/${id}`,
      role: str(m.role, `models.${key}.role`),
      list_price: price(m.list_price, `models.${key}.list_price`),
      list_price_source: str(m.list_price_source, `models.${key}.list_price_source`),
      paid_price: price(m.paid_price, `models.${key}.paid_price`),
      effort_applies: bool(m.effort_applies, `models.${key}.effort_applies`),
      cache_ttl_s: num(m.cache_ttl_s, `models.${key}.cache_ttl_s`, 1),
      min_interval_s: num(m.min_interval_s, `models.${key}.min_interval_s`),
      tpm_limit: m.tpm_limit === null || m.tpm_limit === undefined ? null : num(m.tpm_limit, `models.${key}.tpm_limit`, 1),
      rejects_foreign_tool_history: bool(m.rejects_foreign_tool_history, `models.${key}.rejects_foreign_tool_history`),
      cache_block_tokens: m.cache_block_tokens === null || m.cache_block_tokens === undefined ? null : num(m.cache_block_tokens, `models.${key}.cache_block_tokens`, 1),
    };
  }
  if (Object.keys(models).length === 0) fail("models is empty");

  if (!Array.isArray(r.ladder) || r.ladder.length === 0) fail("ladder must be a non-empty list");
  const ladder: Rung[] = r.ladder.map((x: unknown, i: number) => {
    const o = obj(x, `ladder[${i}]`);
    const rung = { rung: str(o.rung, `ladder[${i}].rung`), model: str(o.model, `ladder[${i}].model`), effort: str(o.effort, `ladder[${i}].effort`) };
    if (!models[rung.model]) fail(`ladder[${i}].model ${rung.model} is not in models`);
    if (!EFFORTS.has(rung.effort)) fail(`ladder[${i}].effort ${rung.effort} is not a Pi thinking level`);
    return rung;
  });
  const rungNames = new Set(ladder.map((x) => x.rung));
  if (rungNames.size !== ladder.length) fail("ladder rung names must be unique");
  const rungRef = (v: unknown, where: string) => {
    const s = str(v, where);
    if (!rungNames.has(s)) fail(`${where} names rung ${s}, which is not on the ladder`);
    return s;
  };

  const tiers: Record<string, string> = {};
  for (const [t, v] of Object.entries(obj(r.tiers, "tiers"))) tiers[t] = rungRef(v, `tiers.${t}`);

  const floors: Floor[] = (Array.isArray(r.floors) ? r.floors : fail("floors must be a list")).map((x: unknown, i: number) => {
    const f = obj(x, `floors[${i}]`);
    const paths = Array.isArray(f.paths) && f.paths.length > 0 ? f.paths.map((p: unknown, j: number) => str(p, `floors[${i}].paths[${j}]`)) : fail(`floors[${i}].paths must be a non-empty list`);
    const min_tier = str(f.min_tier, `floors[${i}].min_tier`);
    if (!tiers[min_tier]) fail(`floors[${i}].min_tier ${min_tier} is not in tiers`);
    return { name: str(f.name, `floors[${i}].name`), paths, min_tier, sticky: bool(f.sticky, `floors[${i}].sticky`) };
  });

  const lat = obj(r.latency, "latency");
  const up = obj(r.step_up, "step_up");
  const ns = obj(r.no_switch, "no_switch");
  const exempt = Array.isArray(ns.exempt_from_warm_cache) ? ns.exempt_from_warm_cache.map((x: unknown) => str(x, "no_switch.exempt_from_warm_cache[]")) : fail("no_switch.exempt_from_warm_cache must be a list");
  const allowedExempt = new Set(["floor", "step_up", "cost_ceiling", "latency"]);
  for (const e of exempt) if (!allowedExempt.has(e)) fail(`no_switch.exempt_from_warm_cache: unknown reason ${e}`);
  const sub = obj(r.subtasks, "subtasks");
  const llm = obj(obj(r.engines, "engines").llm, "engines.llm");

  return {
    version,
    models,
    ladder,
    tiers,
    start_rung: rungRef(r.start_rung, "start_rung"),
    cost_ceiling_usd_per_task: num(r.cost_ceiling_usd_per_task, "cost_ceiling_usd_per_task"),
    latency: { target_s: num(lat.target_s, "latency.target_s", 1), slow_calls_in_a_row: num(lat.slow_calls_in_a_row, "latency.slow_calls_in_a_row", 1) },
    floors,
    step_up: {
      failed_after_edit: { consecutive: num(obj(up.failed_after_edit, "step_up.failed_after_edit").consecutive, "step_up.failed_after_edit.consecutive", 1) },
      same_file_edits: { count: num(obj(up.same_file_edits, "step_up.same_file_edits").count, "step_up.same_file_edits.count", 2) },
      no_progress: { turns: num(obj(up.no_progress, "step_up.no_progress").turns, "step_up.no_progress.turns", 1) },
    },
    step_down: {
      good_turns: num(obj(r.step_down, "step_down").good_turns, "step_down.good_turns", 1),
      cold_good_turns: num(obj(r.step_down, "step_down").cold_good_turns, "step_down.cold_good_turns", 1),
    },
    no_switch: {
      during_tool_run: bool(ns.during_tool_run, "no_switch.during_tool_run"),
      on_retry: bool(ns.on_retry, "no_switch.on_retry"),
      warm_cache_unless_pays: bool(ns.warm_cache_unless_pays, "no_switch.warm_cache_unless_pays"),
      exempt_from_warm_cache: exempt,
      min_calls_between_switches: num(ns.min_calls_between_switches, "no_switch.min_calls_between_switches"),
    },
    economics: { payback_horizon_calls: num(obj(r.economics, "economics").payback_horizon_calls, "economics.payback_horizon_calls", 1) },
    subtasks: {
      rung: rungRef(sub.rung, "subtasks.rung"),
      tools: Array.isArray(sub.tools) ? sub.tools.map((t: unknown) => str(t, "subtasks.tools[]")) : fail("subtasks.tools must be a list"),
      timeout_s: num(sub.timeout_s, "subtasks.timeout_s", 1),
    },
    engines: {
      llm: {
        provider: str(llm.provider, "engines.llm.provider"),
        model: str(llm.model, "engines.llm.model"),
        endpoint: str(llm.endpoint, "engines.llm.endpoint"),
        api_key_env: str(llm.api_key_env, "engines.llm.api_key_env"),
        timeout_ms: num(llm.timeout_ms, "engines.llm.timeout_ms", 1),
        fallback_model: llm.fallback_model == null ? null : str(llm.fallback_model, "engines.llm.fallback_model"),
        consult: llm.consult === "every_call" || llm.consult === "decision_points" ? llm.consult : fail(`engines.llm.consult must be decision_points or every_call`),
        near_margin: num(llm.near_margin, "engines.llm.near_margin"),
        every_n_calls: num(llm.every_n_calls, "engines.llm.every_n_calls", 1),
      },
    },
  };
}

// ---- Small helpers shared by engines, guards and economics -------------------------------------------

export function rungIndex(policy: Policy, rung: string): number {
  const i = policy.ladder.findIndex((r) => r.rung === rung);
  if (i < 0) throw new Error(`unknown rung ${rung}`);
  return i;
}
export function rungAt(policy: Policy, i: number): Rung {
  return policy.ladder[Math.max(0, Math.min(policy.ladder.length - 1, i))];
}
export function modelOfRung(policy: Policy, rung: string): ModelSpec {
  return policy.models[policy.ladder[rungIndex(policy, rung)].model];
}
/** R-ALLOW: the rung for a model ref ("provider/id") + effort, or undefined if the model is not allowed. */
export function findRung(policy: Policy, ref: string, effort?: string): Rung | undefined {
  const rungs = policy.ladder.filter((r) => policy.models[r.model].ref === ref);
  return rungs.find((r) => r.effort === effort) ?? rungs[0];
}
