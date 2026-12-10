// Every rule in POLICY.md has code behind it, and every rule id the code uses is in POLICY.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const here = dirname(new URL(import.meta.url).pathname);
const pluginDir = join(here, "..");
const policyMd = join(pluginDir, "..", "..", "POLICY.md");
const RULE = /\bR-[A-Z]+(?:-[A-Z]+)*\b/g;

function codeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f === "test" || f === "node_modules") continue;
    if (statSync(p).isDirectory()) out.push(...codeFiles(p));
    else if (f.endsWith(".ts")) out.push(p);
  }
  return out;
}
const ids = (text: string) => new Set(text.match(RULE) ?? []);

test("POLICY.md rules <-> code rules", () => {
  const doc = ids(readFileSync(policyMd, "utf8"));
  const code = new Set<string>();
  for (const f of codeFiles(pluginDir)) for (const id of ids(readFileSync(f, "utf8"))) code.add(id);
  const undocumented = [...code].filter((x) => !doc.has(x)).sort();
  const unimplemented = [...doc].filter((x) => !code.has(x)).sort();
  assert.deepEqual(undocumented, [], `rules in code but not in POLICY.md: ${undocumented}`);
  assert.deepEqual(unimplemented, [], `rules in POLICY.md with no code: ${unimplemented}`);
  assert.ok(doc.size >= 15, `expected the full rule set, found ${[...doc]}`);
});

test("every policy.yaml section is read by the loader", () => {
  const yaml = readFileSync(join(pluginDir, "policy.yaml"), "utf8");
  const top = [...yaml.matchAll(/^([a-z_]+):/gm)].map((m) => m[1]);
  const loader = readFileSync(join(pluginDir, "src", "policy.ts"), "utf8");
  for (const k of top) assert.ok(loader.includes(`r.${k}`), `policy.yaml section '${k}' is not read by src/policy.ts`);
});
