CREATE TABLE IF NOT EXISTS devices (
  invite TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL,
  mailbox TEXT UNIQUE,
  credential TEXT UNIQUE,
  linked INTEGER
);
CREATE TABLE IF NOT EXISTS notices (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  mailbox TEXT NOT NULL REFERENCES devices(mailbox) ON DELETE CASCADE,
  id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  at INTEGER NOT NULL,
  app TEXT CHECK(app IN ('Nequi','Bancolombia')),
  UNIQUE(mailbox,id)
);
CREATE INDEX IF NOT EXISTS feed ON notices(mailbox,seq);
CREATE INDEX IF NOT EXISTS retention ON notices(at);
