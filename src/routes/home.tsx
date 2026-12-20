import { useEffect, useState } from 'preact/hooks';
import { getRepo } from '../db';

export function Home() {
  const [status, setStatus] = useState('Opening database…');

  useEffect(() => {
    getRepo()
      .then(async repo => {
        const [entries, cats] = await Promise.all([repo.expenses.count(), repo.categories.list()]);
        setStatus(`${entries} expenses · ${cats.length} categories`);
      })
      .catch(err => setStatus(`Database error: ${err.message ?? err}`));
  }, []);

  return (
    <section>
      <h1>Expense Tracker</h1>
      <p class="muted">{status}</p>
    </section>
  );
}
