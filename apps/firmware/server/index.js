import { serialPorts, serialInfo, listSerial, openSerial, serialLog, writeSerial, closeSerial, resetBoard, removeSerial, closeAllSerial } from './serial.js'

export function routes(route) {
  route('GET', '/api/serial/ports', () => serialPorts())
  route('GET', '/api/serial/info', () => serialInfo())
  route('GET', '/api/serial', () => listSerial())
  route('POST', '/api/serial', ({ body }) => openSerial(body))
  route('GET', '/api/serial/:id', ({ params }) => serialLog(params.id))
  route('POST', '/api/serial/:id/write', ({ params, body }) => writeSerial(params.id, body))
  route('POST', '/api/serial/:id/close', ({ params }) => closeSerial(params.id))
  route('POST', '/api/serial/:id/reset', ({ params }) => resetBoard(params.id))
  route('DELETE', '/api/serial/:id', ({ params }) => removeSerial(params.id))
}

export const stop = () => closeAllSerial()
