-- Additive Phase 2 & Unified QB / Favourites Support Migration (Zero destructive drops)
-- Ensures all Phase 2 tables exist idempotently alongside indexes for unified QB & snapshot favourites.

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

CREATE INDEX IF NOT EXISTS idx_exam_q_snap_qid
  ON edge_exam_question_snapshots (question_id);

CREATE INDEX IF NOT EXISTS idx_pyq_cache_sub_year_status
  ON previous_year_questions_cache (subject_id, exam_year, status);
