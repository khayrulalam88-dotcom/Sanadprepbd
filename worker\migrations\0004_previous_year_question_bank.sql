-- Previous Year Question Bank (2012 Onward, 7 Subjects) + Immutable Exam Question Snapshots
-- Strictly isolated from regular question_bank_cache and retired previous_questions collections.

CREATE TABLE IF NOT EXISTS previous_year_bank_meta (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  version_token TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  question_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS previous_year_questions_cache (
  id TEXT PRIMARY KEY,
  exam_year INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  topic_id TEXT,
  question_bn TEXT NOT NULL,
  question_en TEXT NOT NULL,
  options_bn_json TEXT NOT NULL,
  options_en_json TEXT NOT NULL,
  legal_reference TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  synced_version INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pyq_exam_year
  ON previous_year_questions_cache(exam_year);

CREATE INDEX IF NOT EXISTS idx_pyq_subject_id
  ON previous_year_questions_cache(subject_id);

CREATE INDEX IF NOT EXISTS idx_pyq_year_subject
  ON previous_year_questions_cache(exam_year, subject_id);

CREATE INDEX IF NOT EXISTS idx_pyq_difficulty
  ON previous_year_questions_cache(difficulty);

CREATE TABLE IF NOT EXISTS previous_year_question_keys_cache (
  question_id TEXT PRIMARY KEY,
  exam_year INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  correct_option_index INTEGER NOT NULL,
  explanation_bn TEXT NOT NULL DEFAULT '',
  explanation_en TEXT NOT NULL DEFAULT '',
  legal_reference TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS edge_exam_question_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  exam_year INTEGER,
  subject_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exam_q_snapshots_exam_sort
  ON edge_exam_question_snapshots(exam_id, sort_order);

CREATE TABLE IF NOT EXISTS edge_exam_question_key_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  correct_option_index INTEGER NOT NULL,
  explanation_bn TEXT NOT NULL DEFAULT '',
  explanation_en TEXT NOT NULL DEFAULT '',
  legal_reference TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exam_key_snapshots_exam
  ON edge_exam_question_key_snapshots(exam_id);
