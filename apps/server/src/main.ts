import { access, rm } from 'node:fs/promises';
import { createApp } from './app.js';
import { applyPendingRestore } from './modules/settings/restore.js';
import { loadConfig } from './config.js';

try {
  const config = loadConfig();
  await applyPendingRestore(config);
  const app = await createApp(config);
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void app.close().then(() => { process.exitCode = 0; });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  const launcher = Number(process.env.NOVASTREAM_PARENT_PID);
  const stopFile = process.env.NOVASTREAM_STOP_FILE;
  if (process.platform === 'win32' && stopFile) {
    const timer = setInterval(() => {
      void access(stopFile).then(() => {
        clearInterval(timer);
        void rm(stopFile, { force: true }).catch(() => undefined);
        close();
      }, () => undefined);
    }, 300);
    timer.unref();
  }
  if (Number.isSafeInteger(launcher) && launcher > 1) {
    setInterval(() => { if (process.ppid !== launcher) close(); }, 1000).unref();
  }
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (error) {
  console.error(error instanceof Error && error.message.startsWith('Configuración') ? error.message :
    'No se pudo iniciar UmbraStream. Comprueba el puerto, la carpeta de datos y npm run db:migrate.');
  process.exit(1);
}
