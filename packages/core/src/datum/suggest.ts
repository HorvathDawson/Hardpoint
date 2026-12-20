/** Default preset parameters guessed from a file (so a preset shows something sensible at once). */
import { FrontRow, point, type SuspensionFile } from '../saFile';

const FRAME_ROWS = [FrontRow.UpperFramePivotFront, FrontRow.UpperFramePivotRear, FrontRow.LowerFramePivotFront, FrontRow.LowerFramePivotRear];

const framePoints = (f: SuspensionFile) =>
  FRAME_ROWS.flatMap((r) => (['L', 'R'] as const).map((s) => point(f, r, s, 'front'))).filter((p) => p !== null);

/** Frame-rail offset: the innermost front lower frame pivot (distance outboard of centerline). */
export function suggestRailOffset(f: SuspensionFile): number {
  const xs = [FrontRow.LowerFramePivotFront, FrontRow.LowerFramePivotRear]
    .flatMap((r) => (['L', 'R'] as const).map((s) => point(f, r, s, 'front')?.[0]))
    .filter((x): x is number => typeof x === 'number' && x > 0);
  return xs.length ? Math.round(Math.min(...xs) * 100) / 100 : 0;
}

/** Jig/table height: the lowest front frame pivot, rounded down to a whole unit. */
export function suggestTableHeight(f: SuspensionFile): number {
  const ys = framePoints(f).map((p) => p[1]).filter((y) => y > 0);
  return ys.length ? Math.max(0, Math.floor(Math.min(...ys)) - 1) : 0;
}
