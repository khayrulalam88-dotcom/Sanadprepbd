-- Read-Only Viva Favourites & Topic Index Support
CREATE TABLE IF NOT EXISTS edge_viva_favourites (
  user_id TEXT NOT NULL,
  viva_question_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, viva_question_id)
);

CREATE INDEX IF NOT EXISTS idx_edge_viva_favourites_user
  ON edge_viva_favourites(user_id, created_at DESC);
