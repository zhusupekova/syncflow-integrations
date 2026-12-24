import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (import.meta.env.MODE === 'pages') {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      const error = 'Для этой операции запустите сервер локально';
      if (!input.startsWith('/api/external/weather')) window.alert(error);
      return Response.json({ error }, { status: 503 });
    }
    return originalFetch(input, init);
  };
}

createRoot(document.getElementById('root')!).render(<App />);
