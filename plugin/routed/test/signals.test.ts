// Run signals and switch loss, from conversations shaped like Pi's request.messages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sensitiveHits, stepUpRule, switchLoss } from "../src/signals.ts";
import { policy, signalsOf, turn, user } from "./helpers.ts";

test("failures after an edit: trailing failed commands only", () => {
  const m = [user("fix"), ...turn("1", "bash", { command: "pytest" }, false), ...turn("2", "edit", { path: "a.py" }), ...turn("3", "bash", { command: "pytest" }, false), ...turn("4", "bash", { command: "pytest -x" }, false)];
  assert.equal(signalsOf(m).failures_after_edit, 2);
  assert.equal(stepUpRule(policy, signalsOf(m)), "R-UP-FAIL");
  const fixed = [...m, ...turn("5", "bash", { command: "pytest" }, true)];
  assert.equal(signalsOf(fixed).failures_after_edit, 0);
  // failures with no edit before them do not count
  assert.equal(signalsOf([user("x"), ...turn("1", "bash", { command: "ls" }, false), ...turn("2", "bash", { command: "ls" }, false)]).failures_after_edit, 0);
});

test("same file edited 3 times", () => {
  const m = [user("x"), ...turn("1", "edit", { path: "a.py" }), ...turn("2", "edit", { path: "b.py" }), ...turn("3", "edit", { path: "a.py" }), ...turn("4", "write", { path: "a.py" })];
  const s = signalsOf(m);
  assert.deepEqual([s.max_same_file_edits, s.max_same_file], [3, "a.py"]);
  assert.equal(stepUpRule(policy, s), "R-UP-EDITS");
});

test("turns without progress; a command going green is progress", () => {
  const reads = Array.from({ length: 8 }, (_, i) => turn(`r${i}`, "read", { path: `f${i}.py` })).flat();
  assert.equal(signalsOf([user("x"), ...reads]).turns_without_progress, 8);
  assert.equal(stepUpRule(policy, signalsOf([user("x"), ...reads])), "R-UP-STALL");
  const m = [user("x"), ...turn("1", "bash", { command: "t" }, false), ...turn("2", "bash", { command: "t" }, true), ...turn("3", "read", { path: "z" })];
  assert.equal(signalsOf(m).turns_without_progress, 1);
});

test("good turns in a row, and the window restarts at a switch", () => {
  const m = [user("x"), ...turn("1", "bash", { command: "t" }, false), ...turn("2", "read", { path: "a" }), ...turn("3", "read", { path: "b" })];
  assert.equal(signalsOf(m).good_turns_in_row, 2);
  // window starting after the failed turn: the edit history before it is not counted
  const edits = [user("x"), ...turn("1", "edit", { path: "a.py" }), ...turn("2", "edit", { path: "a.py" }), ...turn("3", "edit", { path: "a.py" })];
  assert.equal(signalsOf(edits, 0).max_same_file_edits, 3);
  assert.equal(signalsOf(edits, 5).max_same_file_edits, 1);
});

test("sensitive paths: user text, tool paths, commands; not look-alikes", () => {
  assert.deepEqual(sensitiveHits(policy, [user("bug in src/payments/charge.py")]), ["sensitive-paths"]);
  assert.deepEqual(sensitiveHits(policy, [...turn("1", "read", { path: "auth/login.py" })]), ["sensitive-paths"]);
  assert.deepEqual(sensitiveHits(policy, [...turn("1", "bash", { command: "pytest tests/payments/" })]), ["sensitive-paths"]);
  assert.deepEqual(sensitiveHits(policy, [user("see oauth/ and mypayments/x")]), []);
  // the window does not hide a sensitive path seen earlier
  const m = [user("edit auth/x.py"), ...turn("1", "read", { path: "a" })];
  assert.deepEqual(signalsOf(m, 3).sensitive_hits, ["sensitive-paths"]);
});

test("switch loss: other models' thinking blocks and signatures (what Pi drops)", () => {
  const msgs: any[] = [
    { role: "assistant", provider: "google", model: "gemini-3.5-flash-lite", content: [{ type: "thinking", thinking: "abcd", thinkingSignature: "s1" }, { type: "toolCall", id: "1", name: "read", arguments: {}, thoughtSignature: "s2" }] },
    { role: "assistant", provider: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b", content: [{ type: "thinking", thinking: "zz" }] },
  ];
  const toA = switchLoss(msgs, "nvidia", "nvidia/nemotron-3-ultra-550b-a55b");
  assert.deepEqual([toA.foreign_assistant_messages, toA.thinking_blocks_dropped, toA.thinking_chars_dropped, toA.signatures_dropped], [1, 1, 4, 2]);
  const toM = switchLoss(msgs, "google", "gemini-3.5-flash-lite");
  assert.deepEqual([toM.thinking_blocks_dropped, toM.signatures_dropped], [1, 0]);
});

test("toolCallModels: provider/model refs of assistants that called tools (R-COMPAT input)", async () => {
  const { toolCallModels } = await import("../src/signals.ts");
  const msgs: any[] = [
    { role: "assistant", provider: "nvidia", model: "nvidia/nemotron-3.5-lightning-30b-a3b", content: [{ type: "toolCall", id: "1", name: "read", arguments: {} }] },
    { role: "assistant", provider: "google", model: "gemini-3.5-flash-lite", content: [{ type: "text", text: "no tools" }] },
  ];
  assert.deepEqual(toolCallModels(msgs), ["nvidia/nvidia/nemotron-3.5-lightning-30b-a3b"]);
});
