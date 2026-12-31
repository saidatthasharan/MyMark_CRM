/**
 * Receiver for events pushed by the MyMark ERP adapter (e.g. "an ERPNext sales order was submitted").
 *
 * Not behind Firebase auth: the adapter is a service, so each delivery is authenticated by its
 * signature instead —  X-MyMark-Signature: v1=hex(HMAC-SHA256(ERP_EVENTS_SIGNING_KEY, `${ts}.${rawBody}`))
 * with X-MyMark-Timestamp within ±5 minutes, and X-MyMark-Event-Id de-duplicated.
 * The CRM workspace is derived from the event's adapter tenant through the operator-controlled
 * ERP_ADAPTER_TENANT_MAP; nothing in the payload can pick a different workspace.
 */
import express, { type Express } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { auditLogs, externalRecordMappings, integrations } from '../../db/schema.ts';
import { crmTenantFor } from './adapterClient.ts';
import { ERP_CUSTOMER, ERP_SALES_ORDER } from './erpRoutes.ts';

const MAX_SKEW_SEC = 300;
const seen = new Map<string, number>();

function firstTime(id: string): boolean {
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > 2 * MAX_SKEW_SEC * 1000) seen.delete(k);
  if (seen.has(id)) return false;
  if (seen.size > 50000) seen.delete(seen.keys().next().value as string);
  seen.set(id, now);
  return true;
}

export function verifyEventSignature(secret: string, ts: string | undefined, raw: Buffer, header: string | undefined, nowSec = Math.floor(Date.now() / 1000)) {
  if (!ts || !/^\d{9,11}$/.test(ts) || !header) return false;
  if (Math.abs(nowSec - Number(ts)) > MAX_SKEW_SEC) return false;
  const expected = Buffer.from('v1=' + createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex'));
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const eventSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().regex(/^[a-z0-9-]{1,63}$/),
  type: z.string().regex(/^erp\.[a-z_]+\.[a-z_]+$/),
  occurredAt: z.string().max(40),
  data: z.object({ erpDoctype: z.string().max(140), erpName: z.string().min(1).max(140), mymarkRef: z.string().max(140).nullable() }),
});

const ENTITY_FOR: Record<string, string> = { Customer: ERP_CUSTOMER, 'Sales Order': ERP_SALES_ORDER };

export function registerErpEventReceiver(app: Express) {
  app.post('/api/integrations/erp/events', express.raw({ type: 'application/json', limit: '64kb' }), async (req, res) => {
    const secret = process.env['ERP_EVENTS_SIGNING_KEY'];
    if (!secret) {
      res.status(503).json({ error: 'ERP events are not configured.' });
      return;
    }
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifyEventSignature(secret, req.get('x-mymark-timestamp'), raw, req.get('x-mymark-signature'))) {
      res.status(401).json({ error: 'Invalid event signature.' });
      return;
    }
    let event: z.infer<typeof eventSchema>;
    try {
      const parsed = eventSchema.safeParse(JSON.parse(raw.toString('utf8')));
      if (!parsed.success) throw new Error();
      event = parsed.data;
    } catch {
      res.status(400).json({ error: 'Invalid event payload.' });
      return;
    }
    if (!firstTime(event.id)) {
      res.status(200).json({ duplicate: true });
      return;
    }
    try {
      const tenantId = crmTenantFor(event.tenantId);
      const externalEntity = ENTITY_FOR[event.data.erpDoctype];
      if (!tenantId || !externalEntity) {
        res.status(202).json({ accepted: true, matched: false });
        return;
      }
      const updated = await db
        .update(externalRecordMappings)
        .set({ syncStatus: 'synced', lastSyncedAt: new Date() })
        .where(
          and(
            eq(externalRecordMappings.tenantId, tenantId),
            eq(externalRecordMappings.externalEntity, externalEntity),
            eq(externalRecordMappings.externalId, event.data.erpName)
          )
        )
        .returning({ id: externalRecordMappings.id, localEntity: externalRecordMappings.localEntity, localId: externalRecordMappings.localId });
      if (updated.length) {
        await db
          .update(integrations)
          .set({ lastSyncAt: new Date() })
          .where(and(eq(integrations.tenantId, tenantId), eq(integrations.productKey, 'erp_ops')));
        await db.insert(auditLogs).values(
          updated.map((u) => ({
            tenantId,
            actorUserId: null,
            actorEmail: 'erp-adapter@system.mymark',
            action: `erp.event.${event.type.slice(4)}`,
            entityType: u.localEntity,
            entityId: u.localId,
            summary: `ERP event ${event.type} for ${event.data.erpDoctype} ${event.data.erpName}.`,
          }))
        );
      }
      res.status(202).json({ accepted: true, matched: updated.length > 0 });
    } catch (err) {
      seen.delete(event.id); // nothing was saved, so the adapter's retry must be handled, not dropped as a duplicate
      console.error('ERP event handling failed:', err);
      res.status(500).json({ error: 'Event handling failed.' });
    }
  });
}
