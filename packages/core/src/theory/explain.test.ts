import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as core from '../index';
import { calculators } from '../calc/registry';
import { analyze } from '../session/analysis';
import { resultsModel } from '../session/results';
import { reportFromAnalysis, reportView } from '../panels/report';
import { vehiclePanelModel } from '../panels/vehicle';
import { parseSuspensionFile } from '../saFile';
import { explainOutput, paragraphs, resolveTheoryRef, topicBrowser } from './index';
import { engineVehicle } from '../engineBridge/vehicleModel';

const dir = join(__dirname, '../__fixtures__/examples');
const files = readdirSync(dir)
  .filter((n) => n.endsWith('.sa') && !/resave/i.test(n))
  .map((n) => ({ name: n, file: parseSuspensionFile(readFileSync(join(dir, n), 'latin1')) }));

describe('explainOutput', () => {
  it('is exported from @sa/core', () => {
    expect(core.explainOutput).toBe(explainOutput);
  });

  it('resolves topic ids, output ids and labels', () => {
    expect(explainOutput('camber')?.topics[0].id).toBe('camber');
    expect(explainOutput('front:wheelRate')?.topics.map((t) => t.id)).toEqual(['wheel-rate', 'motion-ratio']);
    expect(explainOutput('Roll center height (F.B.)')?.outputId).toBe('front:rollCenter');
    expect(explainOutput('nonsense value')).toBeNull();
  });

  it('uses the scope for labels shown on both ends', () => {
    expect(resolveTheoryRef('Camber', 'rear')).toBe('rear:camber');
    expect(resolveTheoryRef('Camber', 'front')).toBe('front:camber');
    expect(resolveTheoryRef('IC Forward', 'rear')).toBe('rear:icForward');
    expect(resolveTheoryRef('springRate', 'calc')).toBe('calc:springrate');
    expect(resolveTheoryRef('rollBarArms', 'calc')).toBe('calc:rollbararms');
    expect(resolveTheoryRef('Wheel rate', 'vehicle')).toBe('vehicle:wheelRate');
  });
});

describe('calculators', () => {
  it('every calculator resolves by id', () => {
    for (const c of calculators) expect(explainOutput(c.id, { scope: 'calc' }), c.id).not.toBeNull();
  });
});

describe('panel coverage on the examples', () => {
  it('every results, report and vehicle row has theory', () => {
    const missing = new Set<string>();
    for (const { file } of files) {
      const a = analyze(file, {} as never, core.DEFAULT_PREFS);
      for (const s of resultsModel(a, 'in')) {
        for (const v of s.summary) if (!explainOutput(v.label, { scope: s.id })) missing.add(`results ${s.id}: ${v.label}`);
        for (const g of s.groups) for (const r of g.rows) if (!explainOutput(r.label, { scope: s.id })) missing.add(`results ${s.id}: ${r.label}`);
      }
      const rep = reportView(reportFromAnalysis(file, a, {} as never), {} as never);
      for (const t of rep.tables)
        for (const r of t.rows)
          if (!r.note && !explainOutput(core.reportRowRef(t.id, r.row, r.title), { scope: t.id }))
            missing.add(`report ${t.id}: ${r.row} ${r.title}`);
      const v = engineVehicle(file, { front: a.front, rear: a.rear });
      if (v) {
        const p = vehiclePanelModel(v, file.metric, false);
        for (const r of [...p.headline, ...p.rollStiffness, ...p.distribution, ...p.frequencies, ...p.weights])
          if (!explainOutput(r.label, { scope: 'vehicle' })) missing.add(`vehicle: ${r.label}`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('topic browser', () => {
  it('groups every topic when unfiltered and filters by search', () => {
    const all = topicBrowser();
    expect(all.flatMap((g) => g.topics).length).toBe(core.allTopics().length);
    expect(all.every((g) => g.label && g.topics.length)).toBe(true);
    const rc = topicBrowser('roll center');
    expect(rc.flatMap((g) => g.topics).some((t) => t.id === 'roll-center-force-based')).toBe(true);
  });

  it('splits paragraphs', () => {
    expect(paragraphs('a\n\n b \n  \nc')).toEqual(['a', 'b', 'c']);
  });
});
