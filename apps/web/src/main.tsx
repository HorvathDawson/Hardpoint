import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './panels.css';
import './workbench.css';
import './theory.css';
import App from './App.tsx';
import { phoneViewerUrl } from './mobile/redirect';

// Phones open Hardpoint Pocket (m/), the viewer made for small touch screens, unless the person chose the full workbench.
const pocket = phoneViewerUrl(window.location, window.matchMedia.bind(window));
if (pocket) window.location.replace(pocket);

if (!pocket) createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
