/** Always-visible list of the panels down the right edge: one click brings any of them to the front, open ones are lit. */
import { useEffect, useState } from 'react';
import { useWorkbench } from '../app/workbench';

/** Short names (the rail is narrow) and 20 x 20 line icons, grouped by what they are for. */
const RAIL: readonly (readonly { id: string; label: string; title: string; icon: string }[])[] = [
  [
    { id: 'hardpoints', label: 'Points', title: 'Hardpoints: every pickup point, editable', icon: 'M3 5h14M3 10h14M3 15h14M8 3v14' },
    { id: 'inspector', label: 'Inspect', title: 'Inspector: the selected point', icon: 'M10 2v4M10 14v4M2 10h4M14 10h4M10 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6' },
    { id: 'motion', label: 'Motion', title: 'Motion player: bump, roll, steer', icon: 'M6 3.5v13l11-6.5z' },
  ],
  [
    { id: 'results', label: 'Results', title: 'Results: camber, roll center, anti-dive…', icon: 'M3 17V11h3v6M8.5 17V4h3v13M14 17V8h3v9' },
    { id: 'graphs', label: 'Graphs', title: 'Graphs over bump, roll, steer…', icon: 'M3 3v14h14M5 13l4-5 3 3 5-7' },
    { id: 'rollCenter', label: 'RC path', title: 'Roll center migration', icon: 'M3 16c3-9 8-11 14-11M15 7.5L17.5 5 15 2.500M5 11a1.5 1.5 0 1 0 0 .1' },
    { id: 'bumpSteer', label: 'Bump st.', title: 'Bump steer', icon: 'M10 2v16M7 5l3-3 3 3M7 15l3 3 3-3M4 10h2M14 10h2' },
    { id: 'ackermann', label: 'Ackerm.', title: 'Ackermann', icon: 'M4 3l2 7M12.5 3l4 6M5 6.500h9.500M5 17h10' },
    { id: 'vehicle', label: 'Vehicle', title: 'Vehicle: weights, balance, ride frequency', icon: 'M2 13V10l3-1 2-4h6l2 4 3 1v3zM6 13a1.8 1.8 0 1 0 .1 0M14 13a1.8 1.8 0 1 0 .1 0' },
  ],
  [
    { id: 'geometry', label: 'Edits', title: 'Geometry: whole-car edits (track, ride height, wheelbase…)', icon: 'M2 10h16M5 7l-3 3 3 3M15 7l3 3-3 3M10 4v12' },
    { id: 'optimizer', label: 'Optimize', title: 'Optimizer: move points toward targets', icon: 'M10 3a7 7 0 1 0 .1 0M10 7a3 3 0 1 0 .1 0' },
    { id: 'calculators', label: 'Calcs', title: 'Calculators', icon: 'M4 2h12v16H4zM7 5h6M7 9.500h0M10 9.500h0M13 9.500h0M7 14h0M10 14h0M13 14h0' },
    { id: 'report', label: 'Report', title: 'Report to print', icon: 'M5 2h7l4 4v12H5zM8 9h5M8 12h5M8 15h3' },
  ],
];

export function PanelRail() {
  const { dock, run } = useWorkbench();
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!dock) return;
    const read = () => setShown((cur) => {
      const next = dock.panels.filter((p) => p.api.isVisible).map((p) => p.id);
      return next.length === cur.size && next.every((id) => cur.has(id)) ? cur : new Set(next);
    });
    read();
    const subs = [dock.onDidLayoutChange(read), dock.onDidActivePanelChange(read)];
    return () => subs.forEach((s) => s.dispose());
  }, [dock]);
  return (
    <nav className="rail" aria-label="Panels">
      {RAIL.map((group, i) => (
        <div key={i} className="rail-group">
          {group.map((p) => (
            <button key={p.id} className={`rail-btn${shown.has(p.id) ? ' on' : ''}`} aria-pressed={shown.has(p.id)} onClick={() => run('view.panel', p.id)} title={p.title}>
              <svg viewBox="0 0 20 20" aria-hidden><path d={p.icon} /></svg>
              <span>{p.label}</span>
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}
