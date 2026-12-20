import { render } from 'preact';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { App } from './app';
import { init, onAppHidden, onAppVisible } from './state';
import './styles.css';

// Android hardware back: go back in the app, exit on the home screen.
if (Capacitor.isNativePlatform()) {
  CapApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack && location.pathname !== '/') history.back();
    else CapApp.exitApp();
  });
}

document.addEventListener('visibilitychange', () => (document.hidden ? onAppHidden() : void onAppVisible()));

init();
render(<App />, document.getElementById('app')!);
