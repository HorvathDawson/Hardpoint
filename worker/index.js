// Serves the Suspension Analyzer (apps/web/dist/suspension/) at /suspension/.
// dawsonhorvath.com reaches it through the portfolio site's Worker, which
// forwards /suspension and /suspension/* here over a service binding.
//
// Built files are served as they are. Any other /suspension/ address without a
// file extension gets the app's index.html. On this Worker's own workers.dev
// address the bare root redirects to /suspension/.
const APP = '/suspension/';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/') return Response.redirect(new URL(APP, url), 302);
    if (url.pathname === '/suspension') url.pathname = APP;

    const asset = await env.ASSETS.fetch(new Request(url, request));
    if (asset.status !== 404 || !url.pathname.startsWith(APP)) return asset;

    const last = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
    if (last.includes('.') || (request.method !== 'GET' && request.method !== 'HEAD')) return asset;
    return env.ASSETS.fetch(new Request(new URL(APP, url), request));
  },
};
