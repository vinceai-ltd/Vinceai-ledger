-- Vince Ledger Intelligence, GL Coding, Security Shield & Collaboration Migration

ALTER TABLE extractions ADD COLUMN gl_account TEXT NOT NULL DEFAULT 'General Purchases';
ALTER TABLE extractions ADD COLUMN tax_category TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE extractions ADD COLUMN extraction_latency_ms INTEGER;
ALTER TABLE extractions ADD COLUMN verification_score REAL NOT NULL DEFAULT 1.0;
ALTER TABLE extractions ADD COLUMN security_risk TEXT NOT NULL DEFAULT 'low';

CREATE TABLE IF NOT EXISTS document_notes (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author TEXT NOT NULL DEFAULT 'finance_operator',
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_document_notes_doc
  ON document_notes (document_id, created_at DESC);
