# ADR-0004: Store the stakeholder relationship graph in PostgreSQL

Status: Accepted (2026-12-10)

## Context
Capability 1 requires reporting/working relationships between stakeholders. A graph database was explicitly discouraged without a demonstrated requirement.

## Decision
A `contact_relationships` table holds directed edges between two contacts of the **same account**:
`(tenant_id, account_id, from_contact_id, to_contact_id, relationship_type, notes, created_by_user_id, timestamps)`.
- `relationship_type` ∈ `reports_to`, `works_with`, `influences`, `sponsors`, `blocks`.
- Unique on `(tenant_id, from_contact_id, to_contact_id, relationship_type)`; self-links rejected by a CHECK constraint and by the API.
- Edges cascade-delete with either contact.
- Relationship *strength* is an attribute of the contact's relationship with us (`contacts.relationship_strength`), not of edges.

## Consequences
Account-level graphs are small (tens of nodes), so simple queries suffice. Cross-account relationships (e.g. a consultant across accounts) are out of scope.
