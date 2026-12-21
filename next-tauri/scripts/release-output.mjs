import { resolve } from 'node:path'

// Cargo and the smoke checks must use the same build, including when a
// rehearsal is isolated from existing installers with CARGO_TARGET_DIR.
const target = process.env.CARGO_TARGET_DIR
if (target) process.env.CARGO_TARGET_DIR = resolve(target)
export const releaseDirectory = resolve(process.env.CARGO_TARGET_DIR || resolve(import.meta.dirname, '../src-tauri/target'), 'release')
