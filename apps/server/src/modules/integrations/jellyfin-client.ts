import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../../context.js';

const uid = z.string().regex(/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i);
const optionalTitle = z.string().max(1000).nullish();
const optionalIndex = z.number().int().nullish();
const ticks = z.number().nonnegative().nullish();
const item = z.object({
  Id: uid, Type: z.enum(['Movie', 'Series', 'Episode']), Name: z.string().max(1000),
  OriginalTitle: optionalTitle, SeriesName: optionalTitle, SeriesId: uid.nullish(),
  ProductionYear: optionalIndex, IndexNumber: optionalIndex, ParentIndexNumber: optionalIndex,
  Path: z.string().max(4096).nullish(), ProviderIds: z.record(z.string(), z.string()).nullish(),
  RunTimeTicks: ticks, UserData: z.object({
    Played: z.boolean().optional(), IsFavorite: z.boolean().optional(),
    PlaybackPositionTicks: ticks, LastPlayedDate: z.string().max(80).nullish()
  }).nullish()
});
export type JellyfinItem = z.infer<typeof item>;
const page = z.object({ Items: z.array(z.unknown()).max(1000), TotalRecordCount: z.number().int().nonnegative().optional() });
const login = z.object({ User: z.object({ Id: uid, Name: z.string().max(1000) }), AccessToken: z.string().regex(/^[a-zA-Z0-9._-]{1,512}$/) });

function connection(input: string) {
  const url = URL.canParse(input) ? new URL(input) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || !/^(?:\/[A-Za-z0-9_-]+)*\/?$/.test(url.pathname)) {
    throw new HttpError(400, 'Usa una dirección local de Jellyfin, por ejemplo http://localhost:8096.');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin + url.pathname.replace(/\/$/, '');
}

export async function readJellyfin(url: string, username: string, password: string, cancelled: AbortSignal) {
  const base = connection(url);
  let token = '';
  const device = randomUUID();
  const deadline = AbortSignal.any([cancelled, AbortSignal.timeout(120000)]);
  async function fetchJson<T>(path: string, schema: z.ZodType<T>, body?: object) {
    const authorization = 'MediaBrowser Client="UmbraStream", Device="Local Import", DeviceId="' + device +
      '", Version="0.6.1"' + (token ? ', Token="' + token + '"' : '');
    try {
      const response = await fetch(base + path, {
        redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(10000)]), method: body ? 'POST' : 'GET',
        headers: { Authorization: authorization, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      if (response.status === 401 || response.status === 403) throw new HttpError(422, 'Jellyfin rechazó el acceso. Comprueba el usuario y la contraseña.');
      if (!response.ok) throw new HttpError(502, 'Jellyfin devolvió un error HTTP ' + response.status + '.');
      const stream = response.body?.getReader();
      if (!stream) throw new Error();
      const buffers: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const chunk = await stream.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > 4 * 1024 * 1024) { await stream.cancel(); throw new Error(); }
        buffers.push(chunk.value);
      }
      return schema.parse(JSON.parse(Buffer.concat(buffers).toString('utf8')));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'No se pudo leer la biblioteca de Jellyfin. Comprueba que el servidor esté abierto y la dirección sea correcta.');
    }
  }
  const auth = await fetchJson('/Users/AuthenticateByName', login, { Username: username, Pw: password });
  token = auth.AccessToken;
  const catalog: JellyfinItem[] = [];
  let invalid = 0;
  let start = 0;
  try {
    for (;;) {
      const query = new URLSearchParams({ userId: auth.User.Id, recursive: 'true', includeItemTypes: 'Movie,Series,Episode',
        fields: 'ProviderIds,Path,OriginalTitle', enableUserData: 'true', enableImages: 'false', collapseBoxSetItems: 'false',
        sortBy: 'SortName', startIndex: String(start), limit: '300' });
      const result = await fetchJson('/Items?' + query, page);
      if (!result.Items.length) break;
      for (const row of result.Items) {
        const parsed = item.safeParse(row);
        if (parsed.success) catalog.push(parsed.data);
        else invalid++;
      }
      start += result.Items.length;
      if (start >= (result.TotalRecordCount ?? Infinity) || result.Items.length < 300) break;
      if (start >= 60000) throw new HttpError(422, 'La biblioteca de Jellyfin supera los 60.000 elementos que admite una importación.');
    }
    return { name: auth.User.Name, catalog, invalid };
  } finally {
    // Session tokens are used only while fetching the preview.
    if (!deadline.aborted) await fetch(base + '/Sessions/Logout', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2500),
      headers: { Authorization: 'MediaBrowser Client="UmbraStream", Device="Local Import", DeviceId="' + device + '", Version="0.6.1", Token="' + token + '"' }
    }).then(response => response.body?.cancel()).catch(() => undefined);
  }
}
