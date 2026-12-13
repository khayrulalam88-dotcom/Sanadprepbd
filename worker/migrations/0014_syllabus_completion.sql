-- Sanad Prep BD — Phase 8 Student Syllabus Completion Tracking

CREATE TABLE IF NOT EXISTS edge_syllabus_completions (
  user_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  content_category TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 1,
  completed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_syllabus_completions_user
  ON edge_syllabus_completions (user_id, completed, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_syllabus_completions_user_subject
  ON edge_syllabus_completions (user_id, subject_id, content_category);
