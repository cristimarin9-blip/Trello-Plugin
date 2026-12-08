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
