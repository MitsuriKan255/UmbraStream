import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import sharp from 'sharp';

test('instala, escanea, reproduce, reanuda y administra cuentas', async ({ page, request }, testInfo) => {
  const real = Boolean(process.env.NOVA_E2E_MEDIA);
  if (real) await page.setViewportSize({ width: 1440, height: 900 });
  const forcedHls = process.env.NOVA_E2E_FORCE_HLS === '1';
  if (forcedHls) await page.addInitScript(() => {
    const original = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return type.startsWith('video/x-matroska') ? '' : original.call(this, type);
    };
  });
  const show = real ? 'A Galaxy Next Door' : 'Órbita de prueba';
  const episode = real ? 'Crunch Time With the Princess' : 'Primer episodio';
  const root = process.env.NOVA_E2E_MEDIA ?? resolve('data/e2e-media');
  const testPassword = 'novastream-e2e-password';
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Configura NovaStream' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('nova:opening-seen'))).toBe('1');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await page.getByLabel('Nombre', { exact: true }).fill('Verificación');
  await page.getByLabel('Usuario', { exact: true }).fill('verificacion');
  await page.getByLabel('Contraseña', { exact: true }).fill(testPassword);
  await page.getByRole('button', { name: 'Crear administrador' }).click();
  await expect(page.getByRole('heading', { name: 'Hola, Verificación.' })).toBeVisible();
  await expect(page.locator('.opening-intro')).toHaveCount(0);
  if (real) await page.screenshot({ path: 'data/verify/inicio-vacio.png' });
  await page.getByRole('link', { name: 'Crear biblioteca', exact: true }).click();
  await page.getByLabel('Nombre de la biblioteca').fill('Mi videoteca');
  await page.getByLabel('Tipo de biblioteca').selectOption('show');
  await page.getByRole('button', { name: 'Explorar carpetas' }).click();
  const picker = page.getByRole('dialog', { name: 'Elegir carpeta' });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: root, exact: true }).click();
  await picker.getByRole('button', { name: 'Añadir esta carpeta' }).click();
  await expect(page.getByLabel('Carpetas del servidor')).toHaveValue(root);
  await page.getByRole('button', { name: 'Escaneo', exact: true }).click();
  await page.getByLabel('Nombre de la temporada de especiales').fill('OVA y especiales');
  await page.getByRole('button', { name: 'Metadatos', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Proveedores de episodios' })).toBeVisible();
  await page.getByLabel('Consultar proveedores externos').uncheck();
  const libraryCreated = page.waitForResponse(response => response.url().endsWith('/api/libraries') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Crear y escanear' }).click();
  expect((await libraryCreated).status()).toBe(201);
  await page.getByRole('link', { name: 'Tareas', exact: true }).click();
  await expect(page.getByText('Completado', { exact: true })).toBeVisible({ timeout: 28000 });
  await expect(page.getByText(real ? '12 / 12 archivos' : '2 / 2 archivos', { exact: false })).toBeVisible();
  if (real) await page.screenshot({ path: 'data/verify/tareas.png' });
  await page.getByRole('link', { name: 'Inicio', exact: true }).click();
  const recentName = 'Añadido recientemente en Mi videoteca';
  const homeLibrary = page.getByRole('region', { name: 'Bibliotecas', exact: true });
  const homeRecent = page.getByRole('region', { name: recentName, exact: true });
  await expect(homeLibrary.getByRole('link', { name: /Mi videoteca/ })).toBeVisible();
  await expect(homeRecent.getByText(show, { exact: true })).toBeVisible();
  await expect(homeRecent.locator('.home-episode-count')).toHaveText(real ? '12' : '2');
  await expect(page.locator('.home-shelf h2')).toHaveText(['Bibliotecas', recentName]);
  const featured = page.getByRole('region', { name: 'Recomendaciones destacadas' });
  await expect(featured.getByRole('heading', { name: show, exact: true })).toBeVisible();
  expect((await featured.boundingBox())!.y).toBeLessThan((await homeLibrary.boundingBox())!.y);
  if (real) {
    await expect(featured.locator('.art.loaded')).toHaveCount(1, { timeout: 12000 });
    await expect(homeLibrary.locator('.art.loaded')).toHaveCount(1, { timeout: 12000 });
    await expect(homeRecent.locator('.art.loaded')).toHaveCount(1, { timeout: 12000 });
    await page.screenshot({ path: 'data/verify/inicio.png', animations: 'disabled' });
  }
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Buscar en tu colección' });
  await expect(search).toBeVisible();
  const field = search.getByRole('combobox', { name: 'Buscar contenido' });
  await expect(field).toBeFocused();
  await field.fill(episode);
  await expect(search.getByText('No hay títulos que coincidan.')).toBeVisible();
  await expect(search.getByRole('option')).toHaveCount(0);
  await field.fill(show.toLowerCase());
  await expect(search.getByRole('option')).toHaveCount(1);
  await search.getByRole('button', { name: 'Películas', exact: true }).click();
  await expect(search.getByText('No hay títulos que coincidan.')).toBeVisible();
  await search.getByRole('button', { name: 'Series', exact: true }).click();
  await expect(search.getByRole('option').filter({ hasText: show })).toBeVisible();
  await field.fill(show);
  await expect(search.getByRole('option')).toHaveCount(1);
  if (real) await page.screenshot({ path: 'data/verify/buscador.png', animations: 'disabled' });
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(page.getByRole('heading', { name: show, exact: true })).toBeVisible();
  await expect(search).not.toBeVisible();
  const showId = new URL(page.url()).pathname.split('/').at(-1)!;
  await page.getByRole('button', { name: 'Buscar en tu colección', exact: true }).click();
  await field.fill(show);
  await search.getByRole('button', { name: 'Series', exact: true }).click();
  await search.getByRole('button', { name: 'Ver resultados', exact: true }).click();
  await expect(page).toHaveURL(/\/explorar\?q=.+&kind=show$/);
  await expect(page.locator('.catalog-grid .poster')).toHaveCount(1);
  const catalogUrl = new URL(page.url());
  const onlyTitle = await page.evaluate(async id => (await fetch('/api/media/' + id)).json(), showId);
  await page.route(url => url.pathname === '/api/media' && url.searchParams.has('q'), route => route.fulfill({
    json: { total: 1000, offset: 0, items: Array.from({ length: 1000 }, (_, index) => index === 501 ? onlyTitle : {
      ...onlyTitle, id: 'catalog-fixture-' + index, title: 'Tarjeta ' + index, artwork: null
    }) }
  }));
  await page.reload();
  const cards = page.locator('.catalog-grid .poster');
  await expect.poll(() => cards.count()).toBeGreaterThan(0);
  expect(await cards.count()).toBeLessThan(80);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight / 2, behavior: 'instant' }));
  const middle = page.locator('[data-catalog-index="501"]');
  await middle.scrollIntoViewIfNeeded();
  await expect(middle).toBeVisible();
  const scroll = await page.evaluate(() => window.scrollY);
  await middle.click();
  await page.getByRole('link', { name: 'Volver al catálogo' }).click();
  await expect(page).toHaveURL(catalogUrl.href);
  await expect(middle).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scroll - 80);
  expect(await cards.count()).toBeLessThan(80);
  await middle.click();
  await page.unrouteAll();
  await expect(page.getByRole('button', { name: 'Temporada 1' })).toBeVisible();
  await expect(page.locator('.episode-row')).toHaveCount(real ? 12 : 2);
  await page.getByRole('button', { name: 'Añadir a mi lista', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Quitar de mi lista', exact: true })).toBeVisible();
  if (real) await page.screenshot({ path: 'data/verify/serie.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Editar imágenes', exact: true }).click();
  const artwork = page.getByRole('dialog', { name: 'Editar imágenes' });
  await expect(artwork).toBeVisible();
  await artwork.getByRole('combobox', { name: 'Tipo', exact: true }).selectOption('logo');
  await artwork.getByRole('button', { name: 'Buscar imágenes' }).click();
  await expect(artwork.getByRole('combobox', { name: 'Origen', exact: true })).toBeVisible();
  await artwork.getByLabel('Todos los idiomas').check();
  const logo = await sharp({ create: { width: 250, height: 90, background: '#0cff9988', channels: 4 } }).png().toBuffer();
  await artwork.locator('input[type=file]').setInputFiles({ name: 'test-logo.png', mimeType: 'image/png', buffer: logo });
  await expect(artwork.getByText('Imagen guardada.')).toBeVisible();
  await expect(artwork.getByText('Imagen subida', { exact: true })).toBeVisible();
  await artwork.getByRole('button', { name: 'Restaurar automática' }).click();
  await expect(artwork.getByText('Selección automática restaurada.')).toBeVisible();
  await artwork.getByRole('button', { name: 'Cerrar editor de imágenes' }).click();
  await expect(artwork).toHaveCount(0);
  if (real) await expect(page.locator('.episode-row').first().getByText('HEVC · 1080p · SDR', { exact: true })).toBeVisible();
  await page.locator('.episode-copy').getByRole('link', { name: new RegExp(episode, 'i') }).click();
  await expect(page.locator('.episode-preview img')).toHaveCSS('object-fit', 'contain');
  await expect.poll(() => page.locator('.episode-preview img').evaluate((image: HTMLImageElement) => image.naturalWidth / image.naturalHeight)).toBeGreaterThan(1.5);
  if (real) await page.screenshot({ path: 'data/verify/episodio.png', animations: 'disabled' });
  await page.getByRole('link', { name: show, exact: true }).last().click();
  await page.getByRole('link', { name: 'Reproducir ' + episode, exact: true }).click();
  await expect(page.getByLabel('Audio inicial')).toBeVisible();
  await expect(page.locator('video')).not.toHaveAttribute('src', /.+/);
  await page.getByLabel('Subtítulos iniciales').selectOption('0');
  await page.getByLabel('Recordar pistas de esta serie').check();
  if (real && forcedHls) await page.getByLabel('Audio inicial').selectOption({ label: 'Japonés · AAC' });
  if (real) {
    await expect(page.locator('.playback-setup').getByText('HEVC · 1080p · SDR', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'data/verify/antes-de-reproducir.png', animations: 'disabled' });
  }
  await page.getByRole('button', { name: 'Empezar reproducción' }).click();
  await page.mouse.move(210, 370);
  await expect(page.locator('.player-mode')).toHaveText(real && !forcedHls ? /^(HLS|Directo|Remux)$/ : /^(HLS|Remux)$/, { timeout: 45000 });
  if (await page.locator('.player-mode').textContent() === 'HLS') await expect(page.getByLabel('Calidad de vídeo')).toBeVisible({ timeout: 45000 });
  await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 35000 }).toBeGreaterThan(4);
  await page.mouse.move(250, 400);
  await expect(page.getByLabel('Subtítulos', { exact: true })).toHaveValue('0');
  if (real) {
    await expect(page.locator('[data-caption-mode="ass"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('canvas.JASSUB')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Saltar intro' })).toBeVisible();
    await page.getByRole('slider', { name: 'Posición de reproducción' }).hover();
    await expect.poll(() => page.locator('.seek-preview img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await page.mouse.move(250, 400);
  } else await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.textTracks[0]?.mode)).toBe('showing');
  if (real && forcedHls) {
    await expect(page.getByLabel('Pista de audio')).toHaveValue('1');
  }
  if (real && forcedHls) {
    const slider = page.getByRole('slider', { name: 'Posición de reproducción' });
    const box = await slider.boundingBox();
    await page.mouse.click(box!.x + box!.width * .33, box!.y + box!.height / 2);
    await expect(page.locator('.player-time')).toContainText(/^[7-9]:[0-5][0-9]/, { timeout: 22000 });
    await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => !video.paused && video.currentTime >= 2), { timeout: 22000 }).toBe(true);
    await slider.focus();
    await slider.press('Home');
    await expect.poll(async () => {
      const time = await page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime);
      return time > 4 && time < 20;
    }, { timeout: 22000 }).toBe(true);
  }
  if (process.env.NOVA_E2E_REQUIRE_HARDWARE) await expect(page.locator('.player-output')).toContainText('VideoToolbox');
  if (real) await page.screenshot({ path: forcedHls ? 'data/verify/reproductor-hls.png' : 'data/verify/reproductor.png' });
  await expect(request.get('/api/auth/me').then(result => result.status())).resolves.toBe(401);
  await page.getByRole('link', { name: 'Volver a la ficha' }).click();
  const resume = page.getByRole('link', { name: /^Continuar en/ });
  await expect(resume).toBeVisible();
  await resume.click();
  await page.getByRole('button', { name: /^Continuar viendo/ }).click();
  await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 30000 }).toBeGreaterThan(4);
  await page.getByRole('link', { name: 'Volver a la ficha' }).click();
  await page.getByRole('link', { name: 'Inicio', exact: true }).click();
  await expect(page.locator('.home-shelf h2')).toHaveText(['Bibliotecas', 'Continuar viendo', recentName]);
  const watching = page.getByRole('region', { name: 'Continuar viendo', exact: true });
  await expect(watching.getByText(episode, { exact: false })).toBeVisible();
  await expect(watching.getByRole('progressbar')).toBeVisible();
  await expect(watching.locator('.poster-image')).toHaveCSS('aspect-ratio', '16 / 9');
  if (real) await page.screenshot({ path: 'data/verify/inicio-continuar.png', animations: 'disabled' });
  await page.locator('.home-shelf').filter({ has: page.getByRole('heading', { name: 'Continuar viendo' }) }).locator('a.poster').first().click();
  await page.getByRole('link', { name: 'Volver a la ficha' }).click();
  await page.getByRole('button', { name: 'Marcar como visto' }).click();
  await expect(page.getByRole('button', { name: 'Marcar como no visto' })).toBeVisible();
  await page.getByRole('link', { name: 'Inicio', exact: true }).click();
  await expect(page.locator('.home-shelf h2')).toHaveText(['Bibliotecas', 'A continuación', recentName]);
  await expect(homeRecent.locator('.home-episode-count')).toHaveText(real ? '11' : '1');
  if (real) await page.screenshot({ path: 'data/verify/inicio-a-continuacion.png', animations: 'disabled' });
  const remembered = await page.request.get('/api/me/series/' + showId + '/tracks');
  expect((await remembered.json()).tracks.subtitle.kind).toBeTruthy();
  await featured.getByRole('button', { name: 'Descartar recomendación de ' + show }).click();
  await expect(featured).toHaveCount(0);
  await expect(homeRecent.getByText(show, { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Administración', exact: true }).click();
  const administration = page.getByRole('navigation', { name: 'Administración', exact: true });
  await expect(page.getByRole('heading', { name: 'Panel del servidor', exact: true })).toBeVisible();
  await expect(page.getByText('Versión 0.3.7', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Procesamiento de vídeo' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Contenido indexado' }).getByText(real ? '12' : '2', { exact: true })).toBeVisible();
  if (real) {
    await expect(page.locator('.route-frame')).toHaveCSS('opacity', '1');
    await page.screenshot({ path: 'data/verify/panel-servidor.png', animations: 'disabled' });
  }
  await administration.getByRole('link', { name: 'Revisión de episodios', exact: true }).click();
  await page.getByLabel('Buscar una serie').fill(show);
  await page.getByRole('button', { name: new RegExp(show) }).click();
  await expect(page.getByRole('heading', { name: show, exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Temporada' })).toHaveValue('1');
  await expect(page.getByText('Fichas indexadas')).toBeVisible();

  const mock = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0];
    if (path === '/Sessions/Logout') { response.writeHead(204).end(); return; }
    response.setHeader('Content-Type', 'application/json');
    if (path === '/Users/AuthenticateByName') {
      response.end(JSON.stringify({ User: { Id: '1'.repeat(32), Name: 'Usuario de prueba' }, AccessToken: 'test-jellyfin' }));
    } else if (path === '/Items') {
      response.end(JSON.stringify({ Items: [{ Id: '2'.repeat(32), Type: 'Series', Name: show, ProductionYear: onlyTitle.year,
        UserData: { IsFavorite: true } }] }));
    } else response.writeHead(404).end();
  });
  await new Promise<void>((ready, reject) => { mock.once('error', reject); mock.listen(0, '127.0.0.1', ready); });
  try {
    const address = mock.address();
    if (!address || typeof address === 'string') throw new Error('Dirección de prueba de Jellyfin no disponible.');
    await administration.getByRole('link', { name: 'Importar desde Jellyfin', exact: true }).click();
    await page.getByLabel('Dirección local de Jellyfin').fill('http://localhost:' + address.port);
    await page.getByLabel('Usuario de Jellyfin').fill('jellyfin-prueba');
    await page.getByLabel('Contraseña de Jellyfin').fill('solo-prueba-novastream');
    await page.getByRole('button', { name: 'Preparar vista previa' }).click();
    await expect(page.getByLabel('Importar en ' + show)).toBeChecked();
    await page.getByRole('button', { name: 'Confirmar e importar' }).click();
    await expect(page.getByRole('heading', { name: 'Importación terminada' })).toBeVisible();
  } finally {
    mock.closeAllConnections();
    await new Promise<void>(resolve => mock.close(() => resolve()));
  }

  await administration.getByRole('link', { name: 'Bibliotecas', exact: true }).click();
  await page.getByLabel('Opciones de Mi videoteca').click();
  await page.getByRole('button', { name: 'Reubicar carpeta', exact: true }).click();
  await expect(page.getByLabel('Raíz de origen')).toBeVisible();
  await page.getByRole('button', { name: 'Pausar escaneo para el traslado' }).click();
  await expect(page.getByText(/Escaneo en pausa hasta/)).toBeVisible();
  await page.getByRole('button', { name: 'Reanudar escaneo' }).click();
  await expect(page.getByRole('button', { name: 'Pausar escaneo para el traslado' })).toBeVisible();
  await administration.getByRole('link', { name: 'Almacenamiento', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Caché y copias del servidor' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Copias optimizadas' })).toBeVisible();
  await administration.getByRole('link', { name: 'Copias de seguridad', exact: true }).click();
  await page.getByRole('button', { name: 'Crear copia' }).click();
  await expect(page.getByRole('link', { name: 'Descargar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Verificar copia' }).click();
  await expect(page.getByRole('heading', { name: 'Contenido verificado de la copia' })).toBeVisible();
  await administration.getByRole('link', { name: 'Revisión de metadatos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Títulos por revisar' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Probar TMDB' })).toBeVisible();
  if (real) { await expect(page.locator('.route-frame')).toHaveCSS('opacity', '1'); await page.screenshot({ path: 'data/verify/revision-metadatos.png', animations: 'disabled' }); }
  await administration.getByRole('link', { name: 'General', exact: true }).click();
  await page.getByLabel('Nombre del servidor', { exact: true }).fill('Nova local');
  await page.getByRole('button', { name: 'Guardar nombre del servidor', exact: true }).click();
  await expect(page.getByText('Nombre del servidor guardado.')).toBeVisible();
  await administration.getByRole('link', { name: 'Panel del servidor', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nova local', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Escanear todas', exact: true }).click();
  await expect(page.getByText('1 biblioteca en la cola.')).toBeVisible();
  await administration.getByRole('link', { name: 'Sesiones', exact: true }).click();
  await expect(page.getByText('1 sesión vigente', { exact: true })).toBeVisible();
  await administration.getByRole('link', { name: 'Reproducción', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reproducción y transcodificación' })).toBeVisible();
  await expect(page.getByRole('option', { name: '2160p · 4K UHD' })).toBeAttached();
  if (real) {
    await expect(page.locator('.route-frame')).toHaveCSS('opacity', '1');
    await page.screenshot({ path: 'data/verify/ajustes.png', animations: 'disabled' });
  }
  await page.getByRole('link', { name: 'Catálogo', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar escaneo' }).click();
  await expect(page.getByText('Escaneo automático guardado.')).toBeVisible();
  await administration.getByRole('link', { name: 'Metadatos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Metadatos generales' })).toBeVisible();
  await expect(page.getByLabel('Prioridad de las imágenes locales')).toHaveValue('provider');
  await expect(page.getByRole('button', { name: 'Descargar catálogo IMDb' })).toBeEnabled();
  if (real) {
    await expect(page.locator('.route-frame')).toHaveCSS('opacity', '1');
    await page.screenshot({ path: 'data/verify/proveedores.png', animations: 'disabled' });
  }
  await administration.getByRole('link', { name: 'Catálogo', exact: true }).click();
  await page.getByRole('link', { name: 'Gestionar bibliotecas', exact: true }).click();
  await expect(page.locator('.admin-library-art img')).toBeVisible();
  await page.getByLabel('Opciones de Mi videoteca').click();
  await page.getByRole('button', { name: 'Revisar duplicados', exact: true }).click();
  await page.getByRole('link', { name: 'Tareas', exact: true }).click();
  await expect(page.getByText(/Sin fichas duplicadas detectadas/)).toBeVisible();
  await page.getByRole('link', { name: 'Usuarios', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo usuario' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Invitada');
  await page.getByLabel('Usuario', { exact: true }).fill('invitada');
  await page.getByLabel('Contraseña', { exact: true }).fill(testPassword);
  await page.getByRole('combobox', { name: 'Rol', exact: true }).selectOption('guest');
  await page.getByLabel('Mi videoteca', { exact: true }).check();
  await page.getByRole('button', { name: 'Crear usuario', exact: true }).click();
  await expect(page.getByText('@invitada', { exact: false })).toBeVisible();
  await administration.getByRole('link', { name: 'Diagnóstico de vídeo', exact: true }).click();
  await page.getByLabel('Buscar en el catálogo').fill(show);
  await page.getByRole('button', { name: new RegExp(show) }).click();
  await page.getByRole('link', { name: /^Probar / }).click();
  await page.getByLabel('Forzar transcodificación').check();
  await page.getByRole('button', { name: 'Empezar reproducción' }).click();
  const diagnostic = page.getByRole('region', { name: 'Diagnóstico de reproducción' });
  await expect(diagnostic.locator('div').filter({ has: page.getByText('Inicio', { exact: true }) }).locator('dd')).toContainText(' s', { timeout: 35000 });
  await expect(diagnostic.getByText(/^(VideoToolbox|CPU)$/)).toBeVisible();
  await expect(diagnostic.getByText(/^\d+(?:,\d+)?×$/)).toBeVisible({ timeout: 15000 });
  await page.getByRole('link', { name: 'Volver al diagnóstico' }).click();
  await page.getByRole('button', { name: 'Menú de cuenta' }).click();
  await page.getByRole('link', { name: 'Ajustes personales', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ajustes personales' })).toBeVisible();
  const personal = page.getByRole('navigation', { name: 'Ajustes personales', exact: true });
  await personal.getByRole('link', { name: 'Perfil', exact: true }).click();
  await page.getByLabel('Nombre visible').fill('Nova Test');
  await page.getByRole('button', { name: 'Guardar nombre', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nova Test', exact: true })).toBeVisible();
  await personal.getByRole('link', { name: 'Apariencia', exact: true }).click();
  const themes = page.getByRole('group', { name: 'Tema de NovaStream' });
  await expect(themes.getByRole('radio', { name: 'Negro OLED' })).toBeChecked();
  await expect(themes.getByRole('radio')).toHaveCount(7);
  await themes.getByText('Azul oscuro', { exact: true }).click();
  await page.getByLabel('Densidad de la cuadrícula').selectOption('compact');
  await page.getByRole('spinbutton', { name: 'Elementos por página' }).fill('1000');
  await page.getByLabel('Animaciones').selectOption('reduced');
  await page.getByRole('button', { name: 'Guardar preferencias' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(20, 28, 43)');
  if (real) await page.screenshot({ path: 'data/verify/tema-azul.png', animations: 'disabled' });
  await personal.getByRole('link', { name: 'Subtítulos', exact: true }).click();
  await page.getByLabel('Activación inicial').selectOption('preferred');
  await page.getByLabel('Idioma de subtítulos preferido').selectOption(real ? 'en' : 'es');
  await page.getByLabel('Color del texto').selectOption('yellow');
  await page.getByLabel('Tamaño del texto').selectOption('large');
  await page.getByRole('button', { name: 'Guardar preferencias' }).click();
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible();
  if (real) await page.screenshot({ path: 'data/verify/ajustes-personales.png', animations: 'disabled' });
  await personal.getByRole('link', { name: 'Pantalla de inicio', exact: true }).click();
  await page.getByRole('button', { name: 'Nueva fila', exact: true }).click();
  await page.getByLabel('Nombre de la fila').fill('Mi catálogo fijado');
  await expect(page.getByRole('combobox', { name: 'Sección 1', exact: true })).toHaveValue('libraries');
  await page.getByRole('combobox', { name: 'Sección 1', exact: true }).selectOption('nextUp');
  await expect(page.getByRole('combobox', { name: 'Sección 4', exact: true })).toHaveValue('libraries');
  await page.getByRole('button', { name: 'Restablecer diseño de Inicio' }).click();
  await page.getByRole('checkbox', { name: 'Mostrar recomendaciones destacadas' }).uncheck();
  await expect(page.getByRole('combobox', { name: 'Sección 1', exact: true })).toHaveValue('libraries');
  await page.getByRole('combobox', { name: 'Añadir sección', exact: true }).selectOption('recentEpisodes');
  await page.getByRole('button', { name: 'Guardar preferencias' }).click();
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible();
  await page.getByRole('link', { name: 'Inicio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Bibliotecas', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recomendaciones destacadas' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Episodios recientes' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Mi catálogo fijado' })).toBeVisible();
  const optionsResponse = await page.goto('/cuenta/reproduccion');
  expect(optionsResponse?.status()).toBe(200);
  await expect(page.locator('.app-shell')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'blue');
  await expect(page.locator('.opening-intro')).toHaveCount(0);
  const preferences = await page.evaluate(async () => (await fetch('/api/me/preferences')).json());
  expect(preferences.options).toMatchObject({ pageSize: 1000, subtitleSize: 'large', subtitleColor: 'yellow', featured: false });
  const details = await page.evaluate(async id => (await fetch('/api/media/' + id)).json(), showId);
  const selectedEpisode = details.children.find((item: { title: string }) => item.title === episode);
  expect(selectedEpisode?.id).toBeTruthy();
  await page.goto('/reproducir/' + selectedEpisode.id);
  await expect(page.getByLabel('Subtítulos iniciales')).not.toHaveValue('-1');
  await expect(page.locator('.player-page')).toHaveClass(/captions-large.*captions-yellow/);
  if (!real) {
    await page.getByRole('button', { name: 'Preparar descarga', exact: true }).click();
    await page.getByRole('button', { name: 'Añadir a descargas', exact: true }).click();
    await page.getByRole('link', { name: 'Ver descargas', exact: true }).click();
    await page.getByRole('button', { name: 'Guardar en este dispositivo', exact: true }).click({ timeout: 25000 });
    await expect(page.getByRole('button', { name: 'Guardada en este dispositivo' })).toBeVisible({ timeout: 16000 });
    await page.getByRole('link', { name: 'Abrir descargas guardadas', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Descargas guardadas', exact: true })).toBeVisible();
    await page.context().setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Descargas guardadas', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Reproducir', exact: true }).click();
      await expect.poll(() => page.locator('video').evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(1);
    } finally { await page.context().setOffline(false); }
    await page.goto('/media/' + selectedEpisode.id);
  } else await page.getByRole('link', { name: 'Volver a la ficha' }).click();
  await page.getByRole('button', { name: 'Menú de cuenta' }).click();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  if (real) await page.screenshot({ path: 'data/verify/acceso.png', animations: 'disabled' });

  const profile = await mkdtemp(resolve('data/session-check-'));
  const options = {
    ...testInfo.project.use.launchOptions,
    args: [...(testInfo.project.use.launchOptions?.args ?? []), '--use-mock-keychain'],
    baseURL: testInfo.project.use.baseURL
  };
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, options);
    const signIn = context.pages()[0];
    await signIn.goto('/');
    await signIn.getByLabel('Usuario', { exact: true }).fill('invitada');
    await signIn.getByLabel('Contraseña', { exact: true }).fill(testPassword);
    await signIn.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(signIn.getByRole('region', { name: recentName }).getByText(show, { exact: true })).toBeVisible();
    await context.close();

    context = await chromium.launchPersistentContext(profile, options);
    const reopened = context.pages()[0];
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto('/');
    await expect(reopened.getByRole('region', { name: recentName }).getByText(show, { exact: true })).toBeVisible();
    await expect(reopened.getByRole('link', { name: 'Administración', exact: true })).toHaveCount(0);
    await reopened.emulateMedia({ reducedMotion: 'reduce' });
    await expect(reopened.getByRole('region', { name: recentName }).locator('.poster')).toHaveCSS('animation-name', 'none');
    await reopened.setViewportSize({ width: 390, height: 844 });
    await reopened.getByRole('button', { name: 'Abrir navegación' }).click();
    await expect(reopened.getByRole('navigation', { name: 'Menú principal' })).toBeVisible();
    await reopened.keyboard.press('Escape');
    await expect(reopened.getByRole('navigation', { name: 'Menú principal' })).not.toBeVisible();
    await expect(reopened.locator('.mobile-dock')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    expect(await reopened.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (real) await reopened.screenshot({ path: 'data/verify/movil.png', animations: 'disabled' });
    await reopened.getByRole('button', { name: 'Buscar en tu colección' }).click();
    const mobileSearch = reopened.getByRole('dialog', { name: 'Buscar en tu colección' });
    await mobileSearch.getByRole('combobox').fill(show);
    await expect(mobileSearch.getByRole('option')).toHaveCount(1);
    await expect(mobileSearch).toBeInViewport();
    await reopened.keyboard.press('Escape');
    await expect(mobileSearch).not.toBeVisible();
    await reopened.goto('/cuenta/controles');
    await expect(reopened.getByRole('heading', { name: 'Controles', exact: true })).toBeVisible();
    const controlsLink = reopened.getByRole('navigation', { name: 'Ajustes personales' }).getByRole('link', { name: 'Controles', exact: true });
    await expect(controlsLink).toBeInViewport();
    await reopened.getByLabel('Avance (segundos)').fill('25');
    await reopened.getByRole('button', { name: 'Guardar preferencias' }).click();
    await expect(reopened.getByText('Preferencias guardadas.')).toBeVisible();
    expect(await reopened.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (real) await reopened.screenshot({ path: 'data/verify/ajustes-movil.png', animations: 'disabled' });
    await reopened.getByRole('button', { name: 'Menú de cuenta' }).click();
    await reopened.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(reopened.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
  expect(errors).toEqual([]);
});
