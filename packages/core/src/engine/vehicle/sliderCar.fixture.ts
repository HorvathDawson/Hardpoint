/**
 * Test fixture: the synthetic slider car of equilibrium.test.ts (every wheel rides a straight slider fixed to the
 * body, direction u in the side view, a coil along the slider and a bar on the slider's rise; rigid wheels of radius R
 * with their planes fixed to the body). The slider's travel is also its shock's compression (WS.SHOCK).
 */
import type { F64 } from '../math/v3';
import { WS, type EquilibriumEnd } from './equilibrium';

export const G = 9.80665;
export const L = 2.6, T = 1.5, R = 0.3, H = 0.5, M = 1200;

export function sliderEnd(x0: number, k: number, kb: number, u: [number, number], unsprung = 0, lift = true): EquilibriumEnd {
  const n = Math.hypot(u[0], u[1]);
  const ux = u[0] / n, uz = u[1] / n;
  const s = [0, 0];
  const write = (pl: F64, w: number, sw: number, out: F64, at: number) => {
    const y = w ? T / 2 : -T / 2;
    const g = Math.hypot(pl[0], pl[2]);
    const hx = sw * ux, hz = R + sw * uz;
    out[at + WS.OK] = 1;
    out[at + WS.HUB] = hx; out[at + WS.HUB + 1] = y; out[at + WS.HUB + 2] = hz;
    out[at + WS.CP] = hx - (R * pl[0]) / g; out[at + WS.CP + 1] = y; out[at + WS.CP + 2] = hz - (R * pl[2]) / g;
    out[at + WS.ORG] = hx; out[at + WS.ORG + 1] = y; out[at + WS.ORG + 2] = hz;
    for (let i = 0; i < 9; i++) out[at + WS.F + i] = i % 4 === 0 ? 1 : 0;
    out[at + WS.SPRING] = sw;
    out[at + WS.BAR] = sw * uz;
    out[at + WS.SHOCK] = sw;
    out[at + WS.AX] = 0; out[at + WS.AX + 1] = 1; out[at + WS.AX + 2] = 0;
  };
  const end: EquilibriumEnd = {
    x0, springRate: [k, k], barRate: kb, unsprung: [unsprung, unsprung],
    sample(pl, out, _rack, sink) {
      for (let w = 0; w < 2; w++) {
        const y = w ? T / 2 : -T / 2;
        const g = Math.hypot(pl[0], pl[2]);
        // n · (hub - r g_dir) = c - sink with hub = H0 + s u
        s[w] = (pl[3] - (sink?.[w] ?? 0) + R * g - (pl[1] * y + pl[2] * R)) / (pl[0] * ux + pl[2] * uz);
        write(pl, w, s[w], out, w * WS.SIZE);
      }
      return true;
    },
  };
  if (lift) {
    end.liftStep = 1e-6;
    end.lift = (pl, w, d, out, at) => { write(pl, w, s[w] + d, out, at); return true; };
  }
  return end;
}

