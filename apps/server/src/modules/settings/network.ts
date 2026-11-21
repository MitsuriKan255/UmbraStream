import { networkInterfaces } from 'node:os';
import type { FastifyInstance } from 'fastify';
import type { Context } from '../../context.js';

// En las ediciones descargables el servidor escucha en todas las interfaces y este filtro decide quién entra:
// el propio equipo siempre, la red local y Tailscale si el ajuste lo permite, e internet nunca.
export const lanAccessKey = 'lanAccess';

export function managedNetwork() {
  return process.env.NOVASTREAM_NETWORK === 'managed';
}

export function isLoopback(address: string) {
  const ip = address.replace(/^::ffff:/i, '');
  return ip === '::1' || ip.startsWith('127.');
}

export function isPrivateAddress(address: string) {
  const ip = address.replace(/^::ffff:/i, '').toLowerCase();
  if (isLoopback(ip)) return true;
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(ip);
}

// Primero la red de casa (Wi-Fi o Ethernet) y Tailscale; las VPN y redes virtuales solo si no hay otra.
export function lanAddresses(port: number, interfaces = networkInterfaces()) {
  const found: { url: string; label: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal || !isPrivateAddress(item.address) || item.address.startsWith('169.254.')) continue;
      const [a, b] = item.address.split('.').map(Number);
      const tailscale = a === 100 && b >= 64 && b <= 127;
      const home = /^(en|eth|wlan|wl|Ethernet|Wi-?Fi|WLAN)/i.test(name) && !/^vEthernet/i.test(name);
      found.push({ url: 'http://' + item.address + ':' + port + '/', label: tailscale ? 'Tailscale' : home ? 'Red local' : 'Otra red', rank: home ? 0 : tailscale ? 1 : 2 });
    }
  }
  found.sort((x, y) => x.rank - y.rank);
  const preferred = found.filter(item => item.rank < 2);
  return (preferred.length ? preferred : found).map(({ url, label }) => ({ url, label }));
}

export class NetworkAccess {
  private enabled = true;

  constructor(private readonly ctx: Context) {}

  async load() {
    const row = await this.ctx.db.setting.findUnique({ where: { key: lanAccessKey } });
    this.enabled = row?.value !== 'false';
  }

  set(enabled: boolean) { this.enabled = enabled; }

  view() {
    return { managed: managedNetwork(), enabled: this.enabled, addresses: managedNetwork() ? lanAddresses(this.ctx.config.PORT) : [] };
  }

  register(app: FastifyInstance) {
    if (!managedNetwork()) return;
    app.addHook('onRequest', async (request, reply) => {
      const ip = request.socket.remoteAddress ?? '';
      if (isLoopback(ip)) return;
      if (this.enabled && isPrivateAddress(ip)) return;
      return reply.code(403).type('text/plain; charset=utf-8')
        .send(this.enabled ? 'UmbraStream solo admite conexiones desde la red local.' : 'El acceso desde otros dispositivos está desactivado en este servidor.');
    });
  }
}
