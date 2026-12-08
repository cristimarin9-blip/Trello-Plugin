-- Card history: Clerkly changes (client stage moves etc.) shown in the History tab.
CREATE TABLE IF NOT EXISTS card_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id     TEXT NOT NULL,
  board_id    TEXT NOT NULL,
  at          INTEGER NOT NULL,
  member_id   TEXT,
  member_name TEXT,
  kind        TEXT NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS card_log_card ON card_log(card_id, at);
