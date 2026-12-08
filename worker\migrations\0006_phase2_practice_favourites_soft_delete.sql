-- Phase 2 Migration:
-- 1. Model Test soft delete + authoritative liveDate metadata in edge_exams_cache
-- 2. Persistent per-student Subject Practice unique completion & active practice cycle queues
-- 3. Private per-student Favourite / Wishlist questions

ALTER TABLE edge_exams_cache ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE edge_exams_cache ADD COLUMN deleted_at TEXT;
ALTER TABLE edge_exams_cache ADD COLUMN live_date TEXT;

CREATE INDEX IF NOT EXISTS idx_exams_cache_deleted_active
  ON edge_exams_cache (is_deleted, is_active, is_paid);

CREATE TABLE IF NOT EXISTS edge_subject_practice_progress (
  user_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  last_selected_option INTEGER NOT NULL,
  is_correct INTEGER NOT NULL,
  first_answered_at TEXT NOT NULL,
  last_answered_at TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_practice_progress_user_sub
  ON edge_subject_practice_progress (user_id, subject_id, last_answered_at DESC);

CREATE TABLE IF NOT EXISTS edge_subject_practice_cycles (
  user_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  cycle_number INTEGER NOT NULL DEFAULT 1,
  answered_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, subject_id)
);

CREATE TABLE IF NOT EXISTS edge_favourite_questions (
  user_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  subject_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_favourites_user_sub
  ON edge_favourite_questions (user_id, subject_id, created_at DESC);
