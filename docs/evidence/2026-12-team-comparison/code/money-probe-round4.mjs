const cl = { d: await import("./round4-claude/src/discounts.js"), t: await import("./round4-claude/src/tax.js") };
const bo = { d: await import("./round4-both/src/discounts.js"), t: await import("./round4-both/src/tax.js") };
const cx = await import("./round4-codex/src/" + (await import("node:fs")).readdirSync("./round4-codex/src").find(f => /discount/.test(f)));
const cxt = await import("./round4-codex/src/" + (await import("node:fs")).readdirSync("./round4-codex/src").find(f => /tax/.test(f)));
// exact half-up on integer cents with rational percent p (up to 2 decimals)
const exact = (cents, pct) => { const n = BigInt(cents) * BigInt(Math.round(pct * 100)), d = 10000n; return Number((n * 2n + d) / (2n * d)); };
const D = [[0.35, 90], [4.03, 50], [10.05, 10], [0.15, 33], [19.99, 15], [1.01, 50], [0.05, 10], [2.25, 7.5], [100.1, 12.5]];
let score = { claude: 0, codex: 0, both: 0 }, fails = { claude: [], codex: [], both: [] };
for (const [s, p] of D) {
  const want = exact(Math.round(s * 100), p);
  const got = {
    claude: Math.round(cl.d.applyDiscount(s, { type: "percent", value: p }).discount * 100),
    both: Math.round(bo.d.applyDiscount(s, { type: "percent", value: p }).discount * 100),
    codex: cx.discountAmount(Math.round(s * 100), "X", { X: { type: "percent", amount: p } }, 0),
  };
  for (const k in got) got[k] === want ? score[k]++ : fails[k].push(`${p}% of ${s}: ${got[k]}c, want ${want}c`);
}
// tax: rate 10% on amounts with a half cent
const T = [0.05, 0.15, 1.25, 10.05, 0.35, 2.45];
for (const a of T) {
  const want = exact(Math.round(a * 100), 10);
  const got = {
    claude: Math.round(cl.t.calculateTax(a, "X", { X: 0.1 }) * 100),
    both: Math.round(bo.t.calculateTax(a, "A") * 100),
    codex: cxt.taxAmount(Math.round(a * 100), "X", { X: 10 }),
  };
  for (const k in got) got[k] === want ? score[k]++ : fails[k].push(`tax 10% of ${a}: ${got[k]}c, want ${want}c`);
}
console.log("correct out of", D.length + T.length, JSON.stringify(score)); console.log(JSON.stringify(fails, null, 1));
