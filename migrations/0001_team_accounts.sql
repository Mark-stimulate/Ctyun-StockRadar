CREATE TABLE team_users (
  username TEXT PRIMARY KEY,
  passwordSalt TEXT NOT NULL,
  passwordHash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  createdAt INTEGER NOT NULL
);
CREATE TABLE team_sessions (
  tokenHash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'viewer')),
  adminVersion TEXT,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX team_sessions_user ON team_sessions(username, role);
CREATE INDEX team_sessions_expiration ON team_sessions(expiresAt);
CREATE TABLE login_attempts (
  client TEXT PRIMARY KEY,
  tries INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX login_attempts_expiration ON login_attempts(expiresAt);
