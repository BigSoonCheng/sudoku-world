import { createRoot } from 'react-dom/client';
import './legacy/legacy.css';
import './launch.css';
import { App } from './App';
createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', ({ updates }) => {
    if (updates.some(update => /\/(App\.tsx|legacy\/game\.js)$/.test(update.acceptedPath))) window.location.reload();
  });
}
