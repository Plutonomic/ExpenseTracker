import { formatINR } from '../lib/money';

export function Home() {
  return (
    <section>
      <h1>Expense Tracker</h1>
      <p class="muted">Phase 0 scaffold — {formatINR(0)} tracked so far.</p>
    </section>
  );
}
