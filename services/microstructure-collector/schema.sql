CREATE TABLE IF NOT EXISTS micro_depth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  first_update_id INTEGER NOT NULL,
  final_update_id INTEGER NOT NULL,
  previous_final_update_id INTEGER NOT NULL,
  event_time_ms INTEGER,
  transaction_time_ms INTEGER,
  received_at_ms INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_micro_depth_events_symbol_update
  ON micro_depth_events(symbol, final_update_id);

CREATE INDEX IF NOT EXISTS idx_micro_depth_events_received
  ON micro_depth_events(received_at_ms);

CREATE TABLE IF NOT EXISTS micro_book_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  last_update_id INTEGER NOT NULL,
  event_time_ms INTEGER,
  received_at_ms INTEGER NOT NULL,
  bids_json TEXT NOT NULL,
  asks_json TEXT NOT NULL,
  valid INTEGER NOT NULL,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_micro_book_snapshots_symbol_received
  ON micro_book_snapshots(symbol, received_at_ms);

CREATE TABLE IF NOT EXISTS micro_book_status (
  symbol TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  reason TEXT,
  last_update_id INTEGER,
  last_event_time_ms INTEGER,
  last_transaction_time_ms INTEGER,
  last_received_at_ms INTEGER,
  snapshot_at_ms INTEGER,
  best_bid TEXT,
  best_bid_qty TEXT,
  best_ask TEXT,
  best_ask_qty TEXT,
  spread TEXT,
  applied_events INTEGER NOT NULL DEFAULT 0,
  gap_count INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL
);
