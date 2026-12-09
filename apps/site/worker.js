// Sirve la página y resuelve las descargas con la última release publicada en el repositorio del proyecto.
const repository = 'MitsuriKan255/UmbraStream';
const releasesPage = 'https://github.com/' + repository + '/releases/latest';
const files = { mac: '-macOS.pkg', windows: '-Windows-Setup.exe' };

async function latest(context) {
  const cache = caches.default;
  const key = new Request('https://umbrastream.internal/latest-v2');
  const cached = await cache.match(key);
  if (cached) return cached.json();
  let info = null;
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'UmbraStream-Site' };
    const [response, repo] = await Promise.all([
      fetch('https://api.github.com/repos/' + repository + '/releases?per_page=100', { headers, cf: { cacheTtl: 300 } }),
      fetch('https://api.github.com/repos/' + repository, { headers, cf: { cacheTtl: 300 } }).then(item => item.ok ? item.json() : null, () => null)
    ]);
    if (response.ok) {
      // La versión más alta, no la última creada: las releases antiguas se copiaron después desde UmbraStream-Downloads.
      const number = tag => tag.slice(1).split('.').map(Number);
      const newer = (a, b) => { const [x, y] = [number(a.tag_name), number(b.tag_name)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
      const release = (await response.json()).filter(item => !item.draft && !item.prerelease && /^v\d+\.\d+\.\d+$/.test(item.tag_name)).sort(newer).at(-1);
      if (release) {
        const version = release.tag_name.slice(1);
        const pick = suffix => {
          const asset = release.assets.find(item => item.name === 'UmbraStream-' + version + suffix && item.state === 'uploaded');
          return asset ? { url: asset.browser_download_url, size: asset.size } : null;
        };
        info = { version, date: release.published_at, page: release.html_url, mac: pick(files.mac), windows: pick(files.windows),
          stars: Number.isSafeInteger(repo?.stargazers_count) ? repo.stargazers_count : null };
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
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    if (pathname === '/api/latest') {
      return Response.json(await latest(context), { headers: { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
    }
    const match = pathname.match(/^\/download\/(mac|windows)\/?$/);
    if (match) {
      const info = await latest(context);
      // Solo se redirige a descargas de este repositorio en GitHub.
      const target = [info[match[1]]?.url, info.page].find(url => typeof url === 'string' && url.startsWith('https://github.com/' + repository + '/'));
      return Response.redirect(target ?? releasesPage, 302);
    }
    return env.ASSETS.fetch(request);
  }
};
