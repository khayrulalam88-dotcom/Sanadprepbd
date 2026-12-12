-- Sanad Prep BD — Phase 3 Student Profiles, Unique Student IDs & 72h Trial Model Test Controls

CREATE TABLE IF NOT EXISTS edge_student_profiles (
  uid TEXT PRIMARY KEY,
  student_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  photo_url TEXT NOT NULL DEFAULT '',
  registered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_student_profiles_student_id
  ON edge_student_profiles (student_id);

CREATE INDEX IF NOT EXISTS idx_student_profiles_email
  ON edge_student_profiles (email);

CREATE TABLE IF NOT EXISTS edge_trial_exam_config (
  id TEXT PRIMARY KEY,
  exam_ids_json TEXT NOT NULL DEFAULT '[]',
  max_attempts INTEGER NOT NULL DEFAULT 3,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS edge_trial_exam_reservations (
  user_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, exam_id)
);

CREATE INDEX IF NOT EXISTS idx_trial_exam_reservations_user
  ON edge_trial_exam_reservations (user_id, created_at ASC);
