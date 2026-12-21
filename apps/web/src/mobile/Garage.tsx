/** Car picker for the phone: the bundled examples, the workbench autosave on this device, or a file from the phone. */
import { useStore } from '../app/store';
import { examples } from '../app/io';
import { openFileDialog } from '../app/platform';
import { restoreAction } from '@sa/core';
import { loadAutosave } from '../app/platform';
import { FULL_APP_KEY, hasAutosave, saveLastPick } from './boot';

export function Garage({ onDone }: { onDone: () => void }) {
  const { state, dispatch } = useStore();
  const current = state.doc?.name ?? '';
  const load = (name: string, text: string, from: string) => {
    dispatch({ type: 'load', name, text });
    saveLastPick({ name, text, from });
    onDone();
  };
  const openAutosave = () => {
    const r = restoreAction(loadAutosave());
    if (!r) return;
    dispatch(r);
    saveLastPick(null);
    onDone();
  };
  const openFile = async () => {
    const f = await openFileDialog();
    if (f) load(f.name, f.text, 'file');
  };
  const fullApp = () => {
    try {
      localStorage.setItem(FULL_APP_KEY, '1');
    } catch {
      /* ignore */
    }
    window.location.href = import.meta.env.BASE_URL;
  };
  return (
    <div className="m-garage">
      <div className="m-caption">Pick a car</div>
      <div className="m-garage-actions">
        <button className="m-btn" onClick={() => void openFile()}>
          Open a .susp or .sa file
        </button>
        {hasAutosave() && (
          <button className="m-btn ghost" onClick={openAutosave}>
            My workbench design
          </button>
        )}
      </div>
      <ul className="m-cars">
        {examples.map((e) => (
          <li key={e.file}>
            <button className={`m-car ${e.file === current ? 'on' : ''}`} onClick={() => load(e.file, e.text, 'example')}>
              <span className="m-car-name">{e.name}</span>
              <span className="m-car-file">{e.file.endsWith('.susp') ? 'Hardpoint' : 'Suspension Analyzer file'}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="m-foot">
        <p className="m-muted">This viewer only looks. Edit points, run the optimizer and read the theory in the full workbench. A design link from the workbench (File › Copy share link) opens here too.</p>
        <button className="m-link" onClick={fullApp}>
          Open the full workbench on this phone
        </button>
      </div>
    </div>
  );
}
