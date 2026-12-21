import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './panels.css';
import './workbench.css';
import './theory.css';
import App from './App.tsx';
import { phoneViewerUrl } from './mobile/redirect';
import { refreshLiveExamples } from './app/io';

// Phones open Hardpoint Pocket (m/), the viewer made for small touch screens, unless the person chose the full workbench.
const pocket = phoneViewerUrl(window.location, window.matchMedia.bind(window));
if (pocket) window.location.replace(pocket);

// the A40 example opens as the garage currently has it (bundled copy if that can't be fetched)
if (!pocket)
  void refreshLiveExamples().finally(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
