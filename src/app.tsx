import { LocationProvider, Router, Route } from 'preact-iso';
import { fatal, locked, ready, updateAvailable } from './state';
import { openDownload } from './lib/update';
import { LockScreen } from './ui/lock-screen';
import { BottomNav, Toast } from './ui/components';
import { Home } from './routes/home';
import { Txns } from './routes/txns';
import { TxnForm } from './routes/txn-form';
import { AccountDetail, AccountForm, Accounts } from './routes/accounts';
import { Categories, Lists, More, Owners } from './routes/more';
import { ExportPage, ImportPage } from './routes/excel';
import { SheetView } from './routes/sheet';
import { Insights } from './routes/insights';
import { Budgets } from './routes/budgets';
import { Business } from './routes/business';
import { SettingsPage } from './routes/settings';
import { RecurringPage } from './routes/recurring';

export function App() {
  if (fatal.value) return <main class="shell"><h1>Couldn't open your data</h1><p class="muted">{fatal.value}</p></main>;
  if (!ready.value) return <main class="shell splash">Loading…</main>;
  if (locked.value) return <LockScreen />;
  return (
    <LocationProvider>
      <main class="shell">
        {updateAvailable.value && (
          <div class="update-banner" role="status">
            <span>Version {updateAvailable.value.version} is available</span>
            <button class="btn small primary" onClick={() => openDownload(updateAvailable.value!.apkUrl)}>Download</button>
            <button class="btn small" aria-label="Dismiss" onClick={() => (updateAvailable.value = null)}>Later</button>
          </div>
        )}
        <Router>
          <Route path="/" component={Home} />
          <Route path="/txns" component={Txns} />
          <Route path="/add" component={TxnForm} />
          <Route path="/txn/:id" component={TxnForm} />
          <Route path="/accounts" component={Accounts} />
          <Route path="/accounts/new" component={AccountForm} />
          <Route path="/account/:id" component={AccountDetail} />
          <Route path="/account/:id/edit" component={AccountForm} />
          <Route path="/more" component={More} />
          <Route path="/more/owners" component={Owners} />
          <Route path="/more/categories" component={Categories} />
          <Route path="/more/lists" component={Lists} />
          <Route path="/export" component={ExportPage} />
          <Route path="/import" component={ImportPage} />
          <Route path="/sheet" component={SheetView} />
          <Route path="/insights" component={Insights} />
          <Route path="/budgets" component={Budgets} />
          <Route path="/business" component={Business} />
          <Route path="/settings" component={SettingsPage} />
          <Route path="/recurring" component={RecurringPage} />
          <Route default component={Home} />
        </Router>
      </main>
      <BottomNav />
      <Toast />
    </LocationProvider>
  );
}
