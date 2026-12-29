import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import path from "path"
import fs from "fs"
import { fileURLToPath } from "url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_DIR = path.join(__dirname, "..", "data")
const DB_PATH = path.join(DB_DIR, "moemail.db")

// Ensure data directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true })
}

console.log(`[DB] Migrating database at ${DB_PATH}...`)

const sqlite = new Database(DB_PATH)
sqlite.pragma("journal_mode = WAL")
sqlite.pragma("foreign_keys = ON")

const db = drizzle(sqlite)

// Run migrations from drizzle directory
const migrationsDir = path.join(__dirname, "..", "drizzle")
migrate(db, { migrationsFolder: migrationsDir })

console.log("[DB] Migration complete!")
sqlite.close()