import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.plutonomic.expensetracker',
  appName: 'Expense Tracker',
  webDir: 'dist',
  android: { allowMixedContent: false },
  plugins: {
    // Edge-to-edge: expose exact status/nav bar heights as --safe-area-inset-* CSS vars
    SystemBars: { insetsHandling: 'css', initialViewportFitValueHint: 'cover', style: 'DEFAULT' },
  },
};

export default config;
