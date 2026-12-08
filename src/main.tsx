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

createRoot(document.getElementById('root')!).render(<App />);
