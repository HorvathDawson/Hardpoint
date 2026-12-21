/** When the workbench page should hand a phone over to the phone viewer (m/), keeping a design link with it. */
export const FULL_APP_KEY = 'hardpoint.mobile.fullApp';

export function phoneViewerUrl(loc: Location, matchMedia: (q: string) => MediaQueryList): string | null {
  try {
    if (localStorage.getItem(FULL_APP_KEY)) return null;
  } catch {
    /* storage blocked: still offer the viewer */
  }
  const params = new URLSearchParams(loc.search);
  if (params.has('full')) {
    try {
      localStorage.setItem(FULL_APP_KEY, '1');
    } catch {
      /* ignore */
    }
    return null;
  }
  // theory links from the build log open the workbench's theory drawer, which the viewer does not have
  if (/(^|[#&])theory=/.test(loc.hash)) return null;
  const phone = matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 600px), (max-height: 500px)').matches;
  if (!phone) return null;
  return `${import.meta.env.BASE_URL}m/${loc.search}${loc.hash}`;
}
