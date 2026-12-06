const c = await import("./round2-claude/src/discounts.js"), m = await import("./round2-claude/src/money.js");
const b = await import("./round2-both/src/discounts.js");
const cases = [[0.35, 90, 0.32], [4.03, 50, 2.02], [1.005, 0, 1.01], [10.05, 10, 1.01]];
for (const [s, p, wantDisc] of cases) {
  const cr = c.applyDiscount(s, { type: "percent", value: p });
  let br; try { br = b.applyDiscount(s, { type: "percent", value: p }); } catch (e) { try { br = b.applyDiscount(s, { type: "percentage", value: p }); } catch (e2) { br = String(e2.message).slice(0, 60); } }
  console.log(`subtotal ${s} ${p}%: claude-alone ${JSON.stringify(cr)} | both ${JSON.stringify(br)}`);
}
console.log("roundMoney(0.315)", m.roundMoney(0.315), "roundMoney(1.005)", m.roundMoney(1.005));
