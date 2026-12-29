import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import * as schema from "./schema"
import path from "path"
import fs from "fs"

const DB_DIR = path.join(process.cwd(), "data")
const DB_PATH = path.join(DB_DIR, "moemail.db")

// Ensure data directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true })
}

const sqlite = new Database(DB_PATH)

// Enable WAL mode for better concurrent performance
sqlite.pragma("journal_mode = WAL")
sqlite.pragma("foreign_keys = ON")

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    event TEXT NOT NULL,
    ip TEXT NOT NULL,
    user_agent TEXT,
    username TEXT,
    user_id TEXT,
    api_key_name TEXT
  );
  CREATE INDEX IF NOT EXISTS access_log_created_at_idx ON access_log (created_at);
`)

const db = drizzle(sqlite, { schema })

export const createDb = () => db

export type Db = ReturnType<typeof createDb>
