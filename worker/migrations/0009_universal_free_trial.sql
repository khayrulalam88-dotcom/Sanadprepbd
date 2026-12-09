-- Migration 0009: Universal 3-Day (72-Hour) Free Access Trial Registry
-- Enforces one immutable 72-hour server-anchored trial per student account & normalized email,
-- preventing repeated registration or client tampering from extending free access, while preserving
-- all paid subscription records separately.

CREATE TABLE IF NOT EXISTS edge_free_trials (
  uid TEXT PRIMARY KEY,
  normalized_email TEXT NOT NULL DEFAULT '',
  registered_at TEXT NOT NULL,
  activated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  trial_granted INTEGER NOT NULL DEFAULT 1,
  denial_reason TEXT,
  synced_to_firestore INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_free_trials_email_status
  ON edge_free_trials (normalized_email, status, expires_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_edge_free_trials_granted_email
  ON edge_free_trials (normalized_email)
  WHERE trial_granted = 1 AND normalized_email != '';
