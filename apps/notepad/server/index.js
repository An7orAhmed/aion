import { deleteNote, ensureNotesDir, listNotes, readNote, saveNote } from './notes.js'

export function routes(route) {
  route('GET', '/api/notes', ({ query }) => listNotes(query.get('q')))
  route('GET', '/api/notes/:id', ({ params }) => readNote(params.id))
  route('PUT', '/api/notes/:id', ({ params, body }) => saveNote(params.id, body))
  route('DELETE', '/api/notes/:id', ({ params }) => deleteNote(params.id))
}

export const init = ensureNotesDir
