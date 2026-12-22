/** Car picker for the phone: the bundled examples, the workbench autosave on this device, or a file from the phone. */
import { useStore } from '../app/store';
import { examples } from '../app/io';
import { openFileDialog } from '../app/platform';
import { TOE_READING_OPTIONS, UNIT_PRESETS, restoreAction, withUnitPreset, type ToeReading, type UnitPresetId } from '@sa/core';
import { loadAutosave, loadSettings, saveSettings } from '../app/platform';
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
    const f = await openFileDialog(''); // no type filter: iPhones grey out .susp and .sa when one is given
    if (f) load(f.name, f.text, 'file');
  };
  const setUnits = (id: UnitPresetId) => {
    const prefs = withUnitPreset(state.units, id);
    dispatch({ type: 'setUnits', prefs });
    saveSettings({ ...loadSettings(), units: prefs });
  };
  const setToe = (toeReading: ToeReading) => {
    dispatch({ type: 'setPrefs', patch: { toeReading } });
    saveSettings({ ...loadSettings(), toeReading });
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
      <label className="m-units">
        <span>Units</span>
        <select value={state.units.preset} onChange={(e) => setUnits(e.target.value as UnitPresetId)}>
          {UNIT_PRESETS.filter((p) => p.id !== 'custom' || state.units.preset === 'custom').map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="m-units">
        <span>Toe length</span>
        <select value={state.prefs.toeReading ?? 'radius'} onChange={(e) => setToe(e.target.value as ToeReading)}>
          {TOE_READING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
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
      <section className="m-desk">
        <b>Build your own on a computer</b>
        <p>
          This phone viewer only looks at designs. The full Hardpoint workbench on a desktop lets you build a suspension from
          scratch or from your measurements, move hardpoints, run the optimizer, compare designs, export to Onshape and read
          the theory behind every number. Open <span className="m-url">{window.location.host}{import.meta.env.BASE_URL}</span> on a
          computer. A design link from there (File › Copy share link) opens here too.
        </p>
        <button className="m-link" onClick={fullApp}>
          Open the full workbench on this phone anyway
        </button>
      </section>
    </div>
  );
}
