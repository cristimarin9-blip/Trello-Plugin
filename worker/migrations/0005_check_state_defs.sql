-- The board's own checklist tick states (Checklist tab → Edit tick states). No row = the
-- default states. JSON [{ id, label, icon, color, complete }]; "done" is always there.
CREATE TABLE IF NOT EXISTS check_state_defs (
  board_id   TEXT PRIMARY KEY,
  defs       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
