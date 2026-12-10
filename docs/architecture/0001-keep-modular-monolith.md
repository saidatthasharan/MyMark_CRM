# ADR-0001: Keep the existing modular monolith and stack

Status: Accepted (2026-12-10)

## Context
The CRM is a single Express + React + PostgreSQL (Drizzle) + Firebase Auth application. The brief asks not to replace the stack and to avoid premature infrastructure.

## Decision
Keep the stack. Grow by adding domain modules under `src/server/` (e.g. `customer360.ts`, `permissions.ts`) mounted on the existing `/api/v1` router. Keep PostgreSQL as the single system of record, including for the relationship graph (ADR-0004) and future job queues.

## Consequences
- No new services, brokers or databases until a measured need exists.
- `crmRoutes.ts` should be split by domain over time; new code already follows that pattern.
