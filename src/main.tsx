import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Unregister stale Service Workers on local/preview hosts so preview builds never serve cached assets
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const host = window.location.hostname.toLowerCase();
  const isPreviewHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app') ||
    host.endsWith('.workers.dev');
  if (isPreviewHost) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
