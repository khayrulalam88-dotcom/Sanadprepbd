-- Features 1-4 D1 Schema Extension (Keyless Cloudflare Worker + D1)
-- 1. Previous Year Question Practice attempts & per-question answer history
-- 2. Admin Notice & Announcement Management (scheduled/pinned/targeted/read-tracking + optional FCM token delivery)
-- 3. Package Management & Discount cache mirror (alongside Firestore /packages)

CREATE TABLE IF NOT EXISTS edge_pyq_practice_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  years_json TEXT NOT NULL,
  total_questions INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  incorrect_count INTEGER NOT NULL DEFAULT 0,
  unanswered_count INTEGER NOT NULL DEFAULT 0,
  net_score REAL NOT NULL DEFAULT 0,
  accuracy_percentage REAL NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed')),
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pyq_practice_attempts_user
  ON edge_pyq_practice_attempts (user_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_pyq_practice_attempts_user_subject
  ON edge_pyq_practice_attempts (user_id, subject_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS edge_pyq_practice_answers (
  attempt_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  exam_year INTEGER NOT NULL,
  selected_option INTEGER NOT NULL,
  is_correct INTEGER NOT NULL,
  answered_at TEXT NOT NULL,
  PRIMARY KEY (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_pyq_practice_answers_user_q
  ON edge_pyq_practice_answers (user_id, question_id);

CREATE TABLE IF NOT EXISTS edge_notices (
  id TEXT PRIMARY KEY,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  message_bn TEXT NOT NULL,
  message_en TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'exam_announcement',
      'important_notice',
      'general_announcement',
      'payment_notice',
      'special_announcement'
    )
  ),
  audience_type TEXT NOT NULL CHECK (audience_type IN ('all', 'package', 'free', 'pro')),
  audience_package_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'scheduled', 'published', 'unpublished')),
  scheduled_at TEXT,
  published_at TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  send_push INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  synced_to_firestore INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_edge_notices_status_schedule
  ON edge_notices (status, is_pinned DESC, scheduled_at, created_at DESC);

CREATE TABLE IF NOT EXISTS edge_notice_reads (
  notice_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_edge_notice_reads_user
  ON edge_notice_reads (user_id, read_at DESC);

CREATE TABLE IF NOT EXISTS edge_fcm_tokens (
  user_id TEXT NOT NULL,
  token TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, token)
);

CREATE TABLE IF NOT EXISTS edge_notice_deliveries (
  delivery_key TEXT PRIMARY KEY,
  notice_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_edge_notice_deliveries_notice
  ON edge_notice_deliveries (notice_id, created_at DESC);

CREATE TABLE IF NOT EXISTS edge_packages_cache (
  id TEXT PRIMARY KEY,
  display_order INTEGER NOT NULL DEFAULT 99,
  is_active INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
