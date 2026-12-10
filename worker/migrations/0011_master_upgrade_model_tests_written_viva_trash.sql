-- Migration 0011: Master Upgrade
-- 1) Atomic 1-attempt lock table for the 3 Fixed Designated Model Tests
-- 2) Written Mode questions & student submissions (with review/grading)
-- 3) Strictly Read-Only Viva Mode questions (NO submission/audio tables)
-- 4) Unified 7 canonical subjects x 4 nested categories + Soft-delete Trash & Audit

CREATE TABLE IF NOT EXISTS edge_designated_model_test_locks (
  user_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, exam_id)
);

CREATE INDEX IF NOT EXISTS idx_designated_locks_attempt
  ON edge_designated_model_test_locks (attempt_id);

CREATE TABLE IF NOT EXISTS edge_written_questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  content_category TEXT NOT NULL DEFAULT 'question_answer',
  chapter_id TEXT,
  topic_id TEXT,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  prompt_bn TEXT NOT NULL,
  prompt_en TEXT NOT NULL,
  model_answer_bn TEXT NOT NULL,
  model_answer_en TEXT NOT NULL,
  statutory_reference TEXT NOT NULL DEFAULT '',
  max_marks INTEGER NOT NULL DEFAULT 15,
  published INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_written_questions_subject
  ON edge_written_questions (subject_id, is_deleted, published, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_written_submissions (
  id TEXT PRIMARY KEY,
  written_question_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  student_email TEXT NOT NULL DEFAULT '',
  answer_text TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'submitted',
  awarded_marks REAL,
  admin_feedback TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_written_submissions_user
  ON edge_written_submissions (user_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_written_submissions_question
  ON edge_written_submissions (written_question_id, status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS edge_viva_questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  content_category TEXT NOT NULL DEFAULT 'question_answer',
  chapter_id TEXT,
  topic_id TEXT,
  related_written_id TEXT,
  question_bn TEXT NOT NULL,
  question_en TEXT NOT NULL,
  model_answer_bn TEXT NOT NULL,
  model_answer_en TEXT NOT NULL,
  statutory_reference TEXT NOT NULL DEFAULT '',
  examiner_tip_bn TEXT NOT NULL DEFAULT '',
  examiner_tip_en TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_viva_questions_subject
  ON edge_viva_questions (subject_id, is_deleted, published, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_content_trash_audit (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  subject_id TEXT,
  content_category TEXT,
  title_preview TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  reason TEXT,
  timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_content_trash_audit_time
  ON edge_content_trash_audit (timestamp DESC);

ALTER TABLE edge_study_materials ADD COLUMN subject_id TEXT;
ALTER TABLE edge_study_materials ADD COLUMN content_category TEXT NOT NULL DEFAULT 'dhara';
ALTER TABLE edge_study_materials ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE edge_study_materials ADD COLUMN deleted_at TEXT;
ALTER TABLE edge_study_materials ADD COLUMN deleted_by TEXT;

ALTER TABLE edge_drafting_items ADD COLUMN subject_id TEXT NOT NULL DEFAULT 'sub_cpc';
ALTER TABLE edge_drafting_items ADD COLUMN content_category TEXT NOT NULL DEFAULT 'drafting';
ALTER TABLE edge_drafting_items ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE edge_drafting_items ADD COLUMN deleted_at TEXT;
ALTER TABLE edge_drafting_items ADD COLUMN deleted_by TEXT;

ALTER TABLE edge_problem_solutions ADD COLUMN subject_id TEXT NOT NULL DEFAULT 'sub_cpc';
ALTER TABLE edge_problem_solutions ADD COLUMN content_category TEXT NOT NULL DEFAULT 'problem_solution';
ALTER TABLE edge_problem_solutions ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE edge_problem_solutions ADD COLUMN deleted_at TEXT;
ALTER TABLE edge_problem_solutions ADD COLUMN deleted_by TEXT;
