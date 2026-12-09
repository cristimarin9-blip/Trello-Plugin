-- D1 schema for Clerkly "Fields" (binding DB). Apply once:
--   npx wrangler d1 execute keel-fields --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS boards (
  board_id   TEXT PRIMARY KEY,
  defs       TEXT NOT NULL,            -- JSON list of field definitions
  updated_at INTEGER NOT NULL,
  views      TEXT                      -- JSON list of saved table views
);
CREATE TABLE IF NOT EXISTS cards (
  card_id    TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL,
  vals       TEXT NOT NULL DEFAULT '{}', -- JSON { fieldId: value }
  visible    TEXT,                       -- JSON [fieldId] or NULL = board defaults
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_board ON cards(board_id);
CREATE TABLE IF NOT EXISTS import_samples (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  body       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS card_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id     TEXT NOT NULL,
  board_id    TEXT NOT NULL,
  at          INTEGER NOT NULL,
  member_id   TEXT,
  member_name TEXT,
  kind        TEXT NOT NULL,             -- stage | track | deadline | changed | check
  data        TEXT NOT NULL              -- JSON
);
CREATE INDEX IF NOT EXISTS card_log_card ON card_log(card_id, at);
-- Checklist tick states (Checklist tab): { checkItemId: state } for the states beyond Trello's
-- own ticked / not ticked, e.g. "waiting" or "almost". Done is Trello's own complete state.
CREATE TABLE IF NOT EXISTS check_states (
  card_id    TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL,
  states     TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  -- The card's own extra tick states, after the board's: JSON [{ id, label, icon, color, complete }].
  defs       TEXT
);
-- The board's own checklist tick states (Checklist tab → Edit tick states). No row = the
-- default states. JSON [{ id, label, icon, color, complete }]; "done" is always there.
CREATE TABLE IF NOT EXISTS check_state_defs (
  board_id   TEXT PRIMARY KEY,
  defs       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Card view history (Who viewed tab): one row per view, at most one per member per card
-- every 30 minutes (checked by the worker). The newest 2000 per card are kept.
CREATE TABLE IF NOT EXISTS card_views (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id     TEXT NOT NULL,
  board_id    TEXT NOT NULL,
  at          INTEGER NOT NULL,
  member_id   TEXT NOT NULL,
  member_name TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS card_views_card ON card_views (card_id, at);
CREATE INDEX IF NOT EXISTS card_views_member ON card_views (card_id, member_id, at);
