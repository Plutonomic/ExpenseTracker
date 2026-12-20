import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.plutonomic.expensetracker',
  appName: 'Expense Tracker',
  webDir: 'dist',
  android: { allowMixedContent: false },
};

export default config;
