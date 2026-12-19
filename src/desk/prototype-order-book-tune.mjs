// PROTOTYPE, throwaway. Runs the tuning harness from prototype-order-book.html in Node.
// Usage: node src/desk/prototype-order-book-tune.mjs '{"moodShiftPct":0.5}' [days] [seeds]
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('./prototype-order-book.html', import.meta.url), 'utf8');
const code = html.split('<script>')[1].split('// ===== Page (throwaway) =====')[0];
const { runDays } = new Function(code + ';return { runDays };')();
const params = JSON.parse(process.argv[2] || '{}'), days = +(process.argv[3] || 30), seeds = (process.argv[4] || '11,22,33,44,55').split(',').map(Number);
for (const [n, s] of [['F', 1000], ['KO', 6000], ['NVDA', 12000], ['AAPL', 19000], ['MSFT', 41000]]) {
  const r = seeds.map(seed => runDays(s, seed, params, days)), avg = k => +(r.reduce((a, x) => a + x[k], 0) / r.length).toFixed(2);
  console.log(n, JSON.stringify({ medMovePct: avg('medMovePct'), p80MovePct: avg('p80MovePct'), medSpreadCents: avg('medSpread'), p90SpreadCents: avg('p90Spread'), emptyMinutes: r.reduce((a, x) => a + x.emptyMinutes, 0), fill05Pct: avg('fillPct') }));
}
