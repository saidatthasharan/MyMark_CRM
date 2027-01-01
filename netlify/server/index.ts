/**
 * Netlify Server entry for the MyMark CRM TEST deployment (branch claude/netlify-test-site).
 * Serves only the API; Netlify serves the built React app from dist/.
 * Mirrors the API part of server.ts, which stays the entry point everywhere else.
 */
import express from 'express';
import { crmRouter } from '../../src/server/crmRoutes.ts';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mymark-crm' });
});

app.use('/api/v1', crmRouter);

app.listen(Number(process.env['PORT'] || 3000), () => {
  console.log('MyMark CRM API listening');
});
