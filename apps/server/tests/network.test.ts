import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.js';
import { isPrivateAddress, lanAddresses, NetworkAccess } from '../src/modules/settings/network.js';

describe('acceso desde la red local', () => {
  afterEach(() => { delete process.env.NOVASTREAM_NETWORK; });

  it('distingue direcciones locales, privadas, de Tailscale y públicas', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.1.20', '10.0.0.5', '172.20.1.1', '100.101.102.103', '169.254.3.4', 'fd7a:115c:a1e0::1', 'fe80::1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '::ffff:84.12.3.4', '172.32.0.1', '100.128.0.1', '2001:4860:4860::8888']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('muestra primero la red de casa y Tailscale, y oculta las VPN si hay otra', () => {
    const net = (address: string) => [{ address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null }] as never;
    expect(lanAddresses(4330, { en0: net('192.168.8.192'), utun0: net('10.135.18.152'), utun3: net('100.101.1.2') }))
      .toEqual([{ url: 'http://192.168.8.192:4330/', label: 'Red local' }, { url: 'http://100.101.1.2:4330/', label: 'Tailscale' }]);
    expect(lanAddresses(4330, { utun0: net('10.135.18.152') })).toEqual([{ url: 'http://10.135.18.152:4330/', label: 'Otra red' }]);
    expect(lanAddresses(4330, { 'vEthernet (WSL)': net('172.20.0.1'), 'Wi-Fi': net('192.168.1.5') }))
      .toEqual([{ url: 'http://192.168.1.5:4330/', label: 'Red local' }]);
  });

  async function server(stored: string | null) {
    process.env.NOVASTREAM_NETWORK = 'managed';
    const ctx = { config: { PORT: 4330 }, db: { setting: { findUnique: async () => stored === null ? null : { value: stored } } } } as unknown as Context;
    const network = new NetworkAccess(ctx);
    await network.load();
    const app = Fastify({ logger: false });
    network.register(app);
    app.get('/api/health', async () => ({ service: 'novastream' }));
    return { app, network, from: (remoteAddress: string) => app.inject({ method: 'GET', url: '/api/health', remoteAddress }) };
  }

  it('viene activado por defecto y nunca admite internet', async () => {
    const { app, network, from } = await server(null);
    expect(network.view().enabled).toBe(true);
    expect((await from('127.0.0.1')).statusCode).toBe(200);
    expect((await from('192.168.1.40')).statusCode).toBe(200);
    expect((await from('100.70.1.2')).statusCode).toBe(200);
    expect((await from('84.12.3.4')).statusCode).toBe(403);
    await app.close();
  });

  it('al desactivarlo solo admite este equipo, sin reiniciar', async () => {
    const { app, network, from } = await server('true');
    network.set(false);
    expect((await from('192.168.1.40')).statusCode).toBe(403);
    expect((await from('::1')).statusCode).toBe(200);
    network.set(true);
    expect((await from('192.168.1.40')).statusCode).toBe(200);
    await app.close();
  });

  it('respeta el ajuste guardado y no filtra fuera de las ediciones descargables', async () => {
    const stored = await server('false');
    expect((await stored.from('192.168.1.40')).statusCode).toBe(403);
    await stored.app.close();
    delete process.env.NOVASTREAM_NETWORK;
    const ctx = { config: { PORT: 4328 }, db: {} } as unknown as Context;
    const app = Fastify({ logger: false });
    new NetworkAccess(ctx).register(app);
    app.get('/api/health', async () => ({ ok: true }));
    expect((await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '84.12.3.4' })).statusCode).toBe(200);
    await app.close();
  });
});
