import { LocationProvider, Router, Route } from 'preact-iso';
import { Home } from './routes/home';

export function App() {
  return (
    <LocationProvider>
      <main class="shell">
        <Router>
          <Route path="/" component={Home} />
          <Route default component={Home} />
        </Router>
      </main>
    </LocationProvider>
  );
}
