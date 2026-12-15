import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {getAuthToken} from './lib/api';
import {initTracker} from './lib/track';

initTracker({
  getExtraHeaders: (): Record<string, string> => {
    const token = getAuthToken();
    return token ? {Authorization: `Bearer ${token}`} : {};
  },
});

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForSwUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForSwUpdate) return;
    reloadedForSwUpdate = true;
    window.location.reload();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);

if (
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('debugViewport') === '1' &&
  !document.getElementById('viewport-debug-hud-root')
) {
  void import('./components/ViewportDebugHud')
    .then(({ ViewportDebugHud }) => {
      if (document.getElementById('viewport-debug-hud-root')) return;
      const hudRoot = document.createElement('div');
      hudRoot.id = 'viewport-debug-hud-root';
      document.body.appendChild(hudRoot);
      createRoot(hudRoot).render(<ViewportDebugHud />);
    })
    .catch(() => {});
}
