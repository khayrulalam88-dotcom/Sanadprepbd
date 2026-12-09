-- Migration 0008: Study Materials, PDF/OCR Jobs, 9-Section Taxonomy, Drafting,
-- Problem Solution, 60-Min Verification Exam, Atomic 20-Grant Promo Access, and CSV Bulk Import Logs.
-- Purely additive migration preserving all existing data and functionality.

CREATE TABLE IF NOT EXISTS edge_content_chapters (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  description_bn TEXT,
  description_en TEXT,
  display_order INTEGER NOT NULL DEFAULT 1,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_content_chapters_section
  ON edge_content_chapters(section_id, display_order);

CREATE TABLE IF NOT EXISTS edge_content_topics (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  description_bn TEXT,
  description_en TEXT,
  display_order INTEGER NOT NULL DEFAULT 1,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_content_topics_chapter
  ON edge_content_topics(section_id, chapter_id, display_order);

CREATE TABLE IF NOT EXISTS edge_study_materials (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL,
  chapter_id TEXT,
  topic_id TEXT,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  summary_bn TEXT,
  summary_en TEXT,
  content_html TEXT NOT NULL,
  plain_text TEXT NOT NULL,
  blocks_json TEXT NOT NULL,
  source_file_name TEXT,
  page_count INTEGER NOT NULL DEFAULT 1,
  extraction_method TEXT NOT NULL DEFAULT 'manual',
  ocr_language TEXT,
  average_confidence REAL,
  low_confidence_pages_json TEXT NOT NULL DEFAULT '[]',
  needs_manual_review INTEGER NOT NULL DEFAULT 0,
  approved_by_admin INTEGER NOT NULL DEFAULT 0,
  approved_at TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  pdf_job_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_study_materials_section_pub
  ON edge_study_materials(section_id, published, approved_by_admin, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_pdf_jobs (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  status TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 0,
  digital_pages INTEGER NOT NULL DEFAULT 0,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  average_confidence REAL NOT NULL DEFAULT 100,
  low_confidence_pages_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  material_id TEXT,
  section_id TEXT,
  chapter_id TEXT,
  topic_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdf_jobs_status
  ON edge_pdf_jobs(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_material_bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  material_id TEXT NOT NULL,
  block_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_material_bookmarks_user_mat
  ON edge_material_bookmarks(user_id, material_id);

CREATE TABLE IF NOT EXISTS edge_material_progress (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  material_id TEXT NOT NULL,
  last_block_id TEXT,
  progress_percentage INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_material_progress_user_mat
  ON edge_material_progress(user_id, material_id);

CREATE TABLE IF NOT EXISTS edge_drafting_items (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL DEFAULT 'sec_drafting',
  chapter_id TEXT,
  topic_id TEXT,
  category TEXT NOT NULL,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  scenario_bn TEXT,
  scenario_en TEXT,
  template_text_bn TEXT NOT NULL,
  template_text_en TEXT NOT NULL,
  explanation_bn TEXT NOT NULL,
  explanation_en TEXT NOT NULL,
  statutory_basis TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drafting_items_cat_pub
  ON edge_drafting_items(category, published, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_problem_solutions (
  id TEXT PRIMARY KEY,
  section_id TEXT NOT NULL DEFAULT 'sec_problem_solution',
  chapter_id TEXT,
  topic_id TEXT,
  related_subject_id TEXT,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  scenario_bn TEXT NOT NULL,
  scenario_en TEXT NOT NULL,
  applicable_provisions TEXT NOT NULL,
  reasoning_steps_bn_json TEXT NOT NULL,
  reasoning_steps_en_json TEXT NOT NULL,
  model_answer_bn TEXT NOT NULL,
  model_answer_en TEXT NOT NULL,
  explanation_bn TEXT NOT NULL,
  explanation_en TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_problem_solutions_pub
  ON edge_problem_solutions(related_subject_id, published, updated_at DESC);

CREATE TABLE IF NOT EXISTS edge_verification_config (
  id TEXT PRIMARY KEY,
  title_bn TEXT NOT NULL,
  title_en TEXT NOT NULL,
  description_bn TEXT NOT NULL,
  description_en TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  question_ids_json TEXT NOT NULL,
  promo_grant_limit INTEGER NOT NULL DEFAULT 20,
  require_consent INTEGER NOT NULL DEFAULT 1,
  require_completed_exam INTEGER NOT NULL DEFAULT 1,
  min_answered_count INTEGER NOT NULL DEFAULT 1,
  min_score_percentage REAL,
  allow_duplicate_attempt INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS edge_verification_participants (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  normalized_mobile TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  normalized_email TEXT NOT NULL UNIQUE,
  institution TEXT,
  education_level TEXT,
  user_id TEXT,
  consent_accepted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verification_participants_user
  ON edge_verification_participants(user_id);

CREATE TABLE IF NOT EXISTS edge_verification_attempts (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL,
  config_id TEXT NOT NULL,
  user_id TEXT,
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  start_time TEXT NOT NULL,
  deadline_time TEXT NOT NULL,
  submitted_time TEXT,
  status TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  total_questions INTEGER NOT NULL DEFAULT 0,
  answered_count INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  incorrect_count INTEGER NOT NULL DEFAULT 0,
  unanswered_count INTEGER NOT NULL DEFAULT 0,
  final_score REAL NOT NULL DEFAULT 0,
  percentage REAL NOT NULL DEFAULT 0,
  eligible_for_promo INTEGER NOT NULL DEFAULT 0,
  promo_granted INTEGER NOT NULL DEFAULT 0,
  last_saved_at TEXT NOT NULL,
  questions_snapshot_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_verification_attempts_participant
  ON edge_verification_attempts(participant_id, status, submitted_time DESC);

CREATE TABLE IF NOT EXISTS edge_verification_promo_grants (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL UNIQUE,
  attempt_id TEXT NOT NULL UNIQUE,
  user_id TEXT,
  normalized_mobile TEXT NOT NULL UNIQUE,
  normalized_email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  grant_number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'granted',
  duration_days INTEGER NOT NULL DEFAULT 30,
  granted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_verification_promo_user
  ON edge_verification_promo_grants(user_id, status, expires_at);

CREATE TABLE IF NOT EXISTS edge_csv_import_logs (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  section_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  total_rows INTEGER NOT NULL,
  valid_rows INTEGER NOT NULL,
  imported_count INTEGER NOT NULL,
  duplicate_count INTEGER NOT NULL,
  failed_count INTEGER NOT NULL,
  status TEXT NOT NULL,
  error_summary TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_csv_import_logs_created
  ON edge_csv_import_logs(created_at DESC);
