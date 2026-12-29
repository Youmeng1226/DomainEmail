import fs from "fs"
import path from "path"

const CONFIG_DIR = path.join(process.cwd(), "data")
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json")

let cache: Record<string, string> = {}
let cachedMtimeMs = -1

function ensureDir() {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true })
  }
}

/** Re-reads config.json whenever its mtime changes, so edits made outside the app apply without a restart. */
function load() {
  ensureDir()
  let mtimeMs: number
  try {
    mtimeMs = fs.statSync(CONFIG_PATH).mtimeMs
  } catch {
    cache = {}
    cachedMtimeMs = -1
    return
  }
  if (mtimeMs === cachedMtimeMs) return
  try {
    cache = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"))
    cachedMtimeMs = mtimeMs
  } catch {
    // Keep the previous values if the file is mid-write or malformed.
  }
}

function persist() {
  ensureDir()
  const tmp = `${CONFIG_PATH}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), "utf-8")
  fs.renameSync(tmp, CONFIG_PATH)
  cachedMtimeMs = fs.statSync(CONFIG_PATH).mtimeMs
}

/**
 * Simple KV config store that replaces Cloudflare KV.
 * Uses a JSON file for persistence and an mtime-checked in-memory cache for reads.
 */
export const configStore = {
  async get(key: string): Promise<string | null> {
    load()
    return cache[key] ?? null
  },

  async put(key: string, value: string): Promise<void> {
    load()
    cache[key] = value
    persist()
  },

  async delete(key: string): Promise<void> {
    load()
    delete cache[key]
    persist()
  },
}
