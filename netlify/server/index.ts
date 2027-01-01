/**
 * Netlify Server entry for the MyMark CRM TEST deployment (site mymark-crm-test).
 * Serves only the API; Netlify serves the built React app from dist/ (its headers are in netlify.toml).
 * Mirrors the API part of server.ts, which stays the entry point everywhere else. Keep the two in step.
 */
import express from 'express';
import { crmRouter } from '../../src/server/crmRoutes.ts';
import { registerErpEventReceiver } from '../../src/server/erp/erpEvents.ts';
import { registerConnectApi } from '../../src/server/connect/serviceApi.ts';
import { erpEventsRateLimit, ipRateLimit, securityHeaders, type CspMode } from '../../src/server/security.ts';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const cspMode: CspMode = process.env['CRM_CSP_MODE'] === 'enforce' ? 'enforce' : 'report-only';
// Netlify always serves over HTTPS, so the production headers apply.
app.use(securityHeaders({ production: true, authDomain: firebaseConfig.authDomain, cspMode }));
app.use(ipRateLimit());
app.use(erpEventsRateLimit());
// Before express.json(): the signature covers the raw request body.
registerErpEventReceiver(app);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'mymark-crm' });
});

// Off unless CONNECT_* is set.
registerConnectApi(app);
app.use('/api/v1', crmRouter);

app.listen(Number(process.env['PORT'] || 3000), () => {
  console.log('MyMark CRM API listening');
});
