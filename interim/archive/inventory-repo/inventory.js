// Small inventory library used as the fixture repo for Pi cache experiments.

/** Create an item record. Throws on invalid input. */
export function makeItem(sku, name, price, qty = 0, tags = []) {
  if (typeof sku !== "string" || !/^[A-Z]{3}-\d{4}$/.test(sku)) {
    throw new Error(`invalid sku: ${sku}`);
  }
  if (typeof name !== "string" || name.trim() === "") throw new Error("name required");
  if (!Number.isFinite(price) || price < 0) throw new Error("price must be >= 0");
  if (!Number.isInteger(qty) || qty < 0) throw new Error("qty must be a non-negative integer");
  return { sku, name: name.trim(), price, qty, tags: [...new Set(tags.map((t) => t.toLowerCase()))] };
}

/** Add stock to an item; returns a new item. */
export function restock(item, amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  return { ...item, qty: item.qty + amount };
}

/** Remove stock; throws if not enough is available. */
export function sell(item, amount) {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  if (amount > item.qty) throw new Error(`insufficient stock for ${item.sku}: have ${item.qty}, need ${amount}`);
  return { ...item, qty: item.qty - amount };
}

/**
 * Apply a discount rule to an item's price.
 * Rules: { kind: "percent", value: 0..100 } | { kind: "fixed", value: >= 0 } | { kind: "bulk", minQty, percent }
 */
export function applyDiscount(item, rule, orderQty = 1) {
  let price = item.price;
  switch (rule?.kind) {
    case "percent":
      if (rule.value < 0 || rule.value > 100) throw new Error("percent out of range");
      price = price * (1 - rule.value / 100);
      break;
    case "fixed":
      if (rule.value < 0) throw new Error("fixed discount must be >= 0");
      price = Math.max(0, price - rule.value);
      break;
    case "bulk":
      if (orderQty >= rule.minQty) price = price * (1 - rule.percent / 100);
      break;
    case undefined:
      break;
    default:
      throw new Error(`unknown discount kind: ${rule.kind}`);
  }
  return Math.round(price * 100) / 100;
}

/** Items whose quantity is at or below the threshold, sorted by qty then sku. */
export function lowStock(items, threshold = 5) {
  return items
    .filter((i) => i.qty <= threshold)
    .sort((a, b) => a.qty - b.qty || a.sku.localeCompare(b.sku));
}

/** Group items by tag. Items without tags go under "untagged". */
export function groupByTag(items) {
  const groups = new Map();
  for (const item of items) {
    const tags = item.tags.length ? item.tags : ["untagged"];
    for (const tag of tags) {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(item.sku);
    }
  }
  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** Parse CSV lines "sku,name,price,qty,tag1|tag2" into items, collecting errors per line. */
export function parseCsv(text) {
  const items = [];
  const errors = [];
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.startsWith("#"));
  lines.forEach((line, idx) => {
    const [sku, name, price, qty, tags = ""] = line.split(",").map((s) => s.trim());
    try {
      items.push(makeItem(sku, name, Number(price), Number(qty), tags ? tags.split("|") : []));
    } catch (err) {
      errors.push({ line: idx + 1, message: err.message });
    }
  });
  return { items, errors };
}

/** Render a fixed-width text report of the inventory. */
export function report(items) {
  const header = "SKU       NAME                 PRICE     QTY";
  const rows = items.map(
    (i) => `${i.sku.padEnd(10)}${i.name.slice(0, 20).padEnd(21)}${i.price.toFixed(2).padStart(8)}${String(i.qty).padStart(6)}`,
  );
  return [header, ...rows].join("\n");
}
