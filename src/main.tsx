import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Absolute safety guard against third-party cross-origin iframe "Script error."
if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    console.warn('Caught and guarded global browser error:', event.message || event);
    // Always call preventDefault() for cross-origin or untrackable Script errors to keep preview robust
    if (event.message === 'Script error.' || event.message?.includes('Script error')) {
      event.preventDefault();
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    console.warn('Caught and guarded unhandled promise rejection:', event.reason);
    event.preventDefault();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
