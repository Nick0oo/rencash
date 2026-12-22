import { createApplication } from './composition.mjs';
import { createIngressServer } from './loopback.mjs';
import { withExpoMetro } from './metro-proxy.mjs';
import { withExpoWeb } from './web-static.mjs';

let application;
try {
  const port = Number(process.env.PORT || 8788);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
  const host = process.env.RENCASH_LISTEN_HOST || '127.0.0.1';
  if (host !== '127.0.0.1' && host !== '0.0.0.0') throw new Error('Invalid listen host');
  application = await createApplication();
  const appWithWeb = withExpoWeb(application.fetch, process.env.EXPO_WEB_DIR);
  const server = createIngressServer({
    origin: process.env.RENCASH_ORIGIN,
    fetch: withExpoMetro(appWithWeb, process.env.EXPO_METRO_PORT),
    allowRemote: host === '0.0.0.0',
  });
  server.requestTimeout = 35000;
  server.headersTimeout = 10000;
  let polling;
  const timer = setInterval(() => {
    if (polling) return;
    polling = application.processPendingReceipts()
      .catch(() => console.error('Factus webhook reconciliation unavailable'))
      .finally(() => { polling = undefined; });
  }, 10_000);
  timer.unref();
  // Bogotá stays at UTC-05. Catch up after restarts within the scheduled hour.
  let reportDay, sending;
  const reportTimer = setInterval(() => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (now.getUTCHours() !== 13 || sending || reportDay === today) return;
    sending = application.sendReports()
      .then(() => { reportDay = today; })
      .catch(() => console.error('Daily report processing unavailable'))
      .finally(() => { sending = undefined; });
  }, 30_000);
  reportTimer.unref();
  async function closeApplication() {
    clearInterval(timer);
    clearInterval(reportTimer);
    await Promise.all([polling, sending]);
    await application.close();
  }
  server.on('error', async () => { console.error('Pilot listener unavailable'); await closeApplication(); process.exitCode = 1; });
  server.listen(port, host, () => console.log(`Pilot API ready on ${host}:${port}`));
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; clearInterval(timer); server.close(closeApplication); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
} catch { console.error('Pilot startup unavailable'); if (application) await application.close(); process.exitCode = 1; }
