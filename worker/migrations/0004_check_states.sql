-- Checklist tick states (Checklist tab): { checkItemId: state } for the states beyond Trello's
-- own ticked / not ticked, e.g. "waiting" or "almost". Done is Trello's own complete state.
CREATE TABLE IF NOT EXISTS check_states (
  card_id    TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL,
  states     TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
