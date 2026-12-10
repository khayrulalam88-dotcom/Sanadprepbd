-- Migration 0010: Owner Admin Complimentary Package Access & Permanent Audit Trail
-- Ensures at most one active complimentary assignment per student UID (user_id PRIMARY KEY),
-- completely isolated from paid subscriptions and paymentRequests (zero fake payments/TrxIDs).

CREATE TABLE IF NOT EXISTS edge_complimentary_access (
  user_id TEXT PRIMARY KEY,
  student_name TEXT NOT NULL DEFAULT '',
  student_email TEXT NOT NULL DEFAULT '',
  student_phone TEXT NOT NULL DEFAULT '',
  package_id TEXT NOT NULL,
  package_name_bn TEXT NOT NULL DEFAULT '',
  package_name_en TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  duration_days INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  granted_by_uid TEXT NOT NULL,
  granted_by_email TEXT NOT NULL DEFAULT '',
  granted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by_uid TEXT,
  revoked_by_email TEXT,
  revoke_reason TEXT,
  notes TEXT,
  synced_to_firestore INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_complimentary_access_status_exp
  ON edge_complimentary_access (status, expires_at);

CREATE TABLE IF NOT EXISTS edge_complimentary_audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  package_id TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  timestamp TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  synced_to_firestore INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_complimentary_audit_user_time
  ON edge_complimentary_audit_logs (user_id, timestamp DESC);
