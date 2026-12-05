import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/playfair-display';
// Small capital labels only need these two weights.
import '@fontsource/overpass-mono/500.css';
import '@fontsource/overpass-mono/600.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';

// Installs the offline copy of the app and picks up new versions quietly.
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
