// Sirve la página y resuelve las descargas con la última release publicada en UmbraStream-Downloads.
const repository = 'MitsuriKan255/UmbraStream-Downloads';
const releasesPage = 'https://github.com/' + repository + '/releases/latest';
const files = { mac: '-macOS.pkg', windows: '-Windows-Setup.exe' };

async function latest(context) {
  const cache = caches.default;
  const key = new Request('https://umbrastream.internal/latest-v1');
  const cached = await cache.match(key);
  if (cached) return cached.json();
  let info = null;
  try {
    const response = await fetch('https://api.github.com/repos/' + repository + '/releases?per_page=10', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'UmbraStream-Site' }, cf: { cacheTtl: 300 }
    });
    if (response.ok) {
      const release = (await response.json()).find(item => !item.draft && /^v\d+\.\d+\.\d+$/.test(item.tag_name));
      if (release) {
        const version = release.tag_name.slice(1);
        const pick = suffix => {
          const asset = release.assets.find(item => item.name === 'UmbraStream-' + version + suffix && item.state === 'uploaded');
          return asset ? { url: asset.browser_download_url, size: asset.size } : null;
        };
        info = { version, date: release.published_at, page: release.html_url, mac: pick(files.mac), windows: pick(files.windows) };
      }
    }
  } catch { /* GitHub no disponible: la página enlaza a las releases. */ }
  info ??= { version: null, page: releasesPage, mac: null, windows: null };
  context.waitUntil(cache.put(key, new Response(JSON.stringify(info), { headers: { 'Cache-Control': 'max-age=' + (info.version ? 600 : 60) } })));
  return info;
}

export default {
  async fetch(request, env, context) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/latest') {
      return Response.json(await latest(context), { headers: { 'Cache-Control': 'public, max-age=300' } });
    }
    const match = pathname.match(/^\/download\/(mac|windows)\/?$/);
    if (match) {
      const info = await latest(context);
      return Response.redirect(info[match[1]]?.url ?? info.page ?? releasesPage, 302);
    }
    return env.ASSETS.fetch(request);
  }
};
