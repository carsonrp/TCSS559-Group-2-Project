CREATE TABLE IF NOT EXISTS users_auth (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(50),
  created_at TIMESTAMP DEFAULT NOW()
);

ALTER TABLE calendar_events
  ADD COLUMN IF NOT EXISTS google_event_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS title VARCHAR(200),
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS sync_status VARCHAR(16) NOT NULL DEFAULT 'pending';

UPDATE calendar_events ce
SET title = m.title,
    description = m.description
FROM meetings m
WHERE ce.meeting_id = m.id
  AND ce.title IS NULL;

ALTER TABLE calendar_events
  DROP CONSTRAINT IF EXISTS calendar_events_sync_status_check;
ALTER TABLE calendar_events
  ADD CONSTRAINT calendar_events_sync_status_check
  CHECK (sync_status IN ('pending', 'synced', 'failed'));

ALTER TABLE calendar_events
  DROP CONSTRAINT IF EXISTS calendar_events_meeting_id_fkey;

CREATE TABLE IF NOT EXISTS notification_records (
  id BIGSERIAL PRIMARY KEY,
  type VARCHAR(80) NOT NULL,
  email VARCHAR(255) NOT NULL,
  meeting_title VARCHAR(200) NOT NULL,
  delivery_status VARCHAR(16) NOT NULL CHECK (delivery_status IN ('mocked', 'sent', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_records_created_at
  ON notification_records (created_at DESC);
