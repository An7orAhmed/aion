import { listTerminals, closeAllTerminals, openTerminal } from './terminal.js'

export function routes(route) {
  route('GET', '/api/terminals', () => listTerminals())
}

export const sockets = { '/ws/terminal': openTerminal }

export const stop = () => closeAllTerminals()
