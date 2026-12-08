-- A card's own extra checklist tick states (Checklist tab → Edit tick states → This card only),
-- shown after the board's states. JSON [{ id, label, icon, color, complete }]; NULL = none.
ALTER TABLE check_states ADD COLUMN defs TEXT;
