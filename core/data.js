import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DATA_DIR, HOME } from './files.js'

export const ROOT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const KNOWLEDGE_DIR = path.join(DATA_DIR, 'knowledge')
export const LESSONS_DIR = path.join(DATA_DIR, 'lessons')
export const INSTRUCTIONS_DIR = path.join(DATA_DIR, 'agents')
export const LIBRARY_DIR = path.join(DATA_DIR, 'libraries')
export const SYMBOLS_DIR = path.join(LIBRARY_DIR, 'symbols')
export const FOOTPRINTS_DIR = path.join(LIBRARY_DIR, 'footprints')
export const MODELS_DIR = path.join(LIBRARY_DIR, 'models')
export const KICAD_DIR = path.join(LIBRARY_DIR, 'kicad')

export const WORKS_DIR = path.join(HOME, 'Movies', 'AION')

export const ensureDataDirs = () => Promise.all([KNOWLEDGE_DIR, LESSONS_DIR, INSTRUCTIONS_DIR, SYMBOLS_DIR, FOOTPRINTS_DIR, MODELS_DIR].map(dir => fsp.mkdir(dir, { recursive: true })))
