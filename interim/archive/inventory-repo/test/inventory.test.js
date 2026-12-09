import { test } from "node:test";
import assert from "node:assert/strict";
import { makeItem, restock, sell, applyDiscount, lowStock, groupByTag, parseCsv, report } from "../inventory.js";

const a = makeItem("ABC-0001", "Widget", 10, 3, ["Tools", "tools", "Metal"]);
const b = makeItem("XYZ-0002", "Gadget", 25.5, 12);

test("makeItem normalizes tags", () => assert.deepEqual(a.tags, ["tools", "metal"]));
test("makeItem rejects bad sku", () => assert.throws(() => makeItem("bad", "x", 1)));
test("restock and sell", () => assert.equal(sell(restock(a, 2), 4).qty, 1));
test("sell rejects oversell", () => assert.throws(() => sell(a, 99)));
test("percent discount", () => assert.equal(applyDiscount(a, { kind: "percent", value: 15 }), 8.5));
test("fixed discount floors at zero", () => assert.equal(applyDiscount(a, { kind: "fixed", value: 50 }), 0));
test("bulk discount", () => assert.equal(applyDiscount(b, { kind: "bulk", minQty: 10, percent: 10 }, 10), 22.95));
test("lowStock", () => assert.deepEqual(lowStock([a, b]).map((i) => i.sku), ["ABC-0001"]));
test("groupByTag", () => assert.deepEqual(groupByTag([a, b]), { metal: ["ABC-0001"], tools: ["ABC-0001"], untagged: ["XYZ-0002"] }));
test("parseCsv collects errors", () => {
  const { items, errors } = parseCsv("ABC-0003,Bolt,0.5,100,hw\nbad,Nope,1,1\n");
  assert.equal(items.length, 1);
  assert.equal(errors[0].line, 2);
});
test("report has header", () => assert.match(report([a]), /^SKU/));
