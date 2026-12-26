-- SQLite/D1 port of backend/alembic/versions/8a5eb1b232e8_create_experiments_table.py.
-- UUID -> TEXT, NUMERIC(12,2) -> TEXT (decimal string, keeps exact cents),
-- JSONB -> TEXT holding a JSON array, timestamptz -> ISO-8601 TEXT in UTC.
CREATE TABLE experiments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  hypothesis TEXT NOT NULL,
  target_audience TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (length(channel) BETWEEN 1 AND 50),
  budget_amount TEXT,
  currency_code TEXT NOT NULL DEFAULT 'INR' CHECK (length(currency_code) = 3),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'planned', 'running', 'completed', 'paused', 'cancelled')),
  execution_steps TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(execution_steps)),
  success_metric TEXT NOT NULL,
  actual_result TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX ix_experiments_status ON experiments (status);
CREATE INDEX ix_experiments_created_at ON experiments (created_at);
