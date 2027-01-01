import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { crmRouter } from './src/server/crmRoutes.ts';
import { registerErpEventReceiver } from './src/server/erp/erpEvents.ts';
import { registerMySourceSupplierApi } from './src/server/mysource/supplierApi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env['PORT'] || 3000);

  app.set('trust proxy', 1);
  // Signed service-to-service events from the MyMark ERP adapter. Registered before express.json()
  // because the signature covers the raw request body.
  registerErpEventReceiver(app);
  app.use(express.json({ limit: '1mb' }));
  // Machine-to-machine supplier reads for MySource. Uses a dedicated HS256 service identity,
  // operator-controlled tenant map and suppliers:read-only scope (not Firebase user auth).
  registerMySourceSupplierApi(app);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'mymark-crm' });
  });

  app.use('/api/v1', crmRouter);

  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*path', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MyMark CRM server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MyMark CRM server:', err);
  process.exit(1);
});
