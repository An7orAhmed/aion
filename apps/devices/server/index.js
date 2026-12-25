import { closeAllMirrors, openMirror } from './mirror.js'
import { adbStatus, setAdbPath, connectDevice, disconnectDevice, goWireless, pairByCode, startQrPairing, stopQrPairing, screenshot } from './adb.js'

export function routes(route) {
  route('GET', '/api/adb', ({ query }) => adbStatus({ fresh: query.get('fresh') === '1' }))
  route('POST', '/api/adb/path', ({ body }) => setAdbPath(body.path))
  route('POST', '/api/adb/connect', ({ body }) => connectDevice(body.host))
  route('POST', '/api/adb/disconnect', ({ body }) => disconnectDevice(body.serial))
  route('POST', '/api/adb/wireless', ({ body }) => goWireless(body.serial))
  route('POST', '/api/adb/pair', ({ body }) => pairByCode(body))
  route('POST', '/api/adb/qr', () => startQrPairing())
  route('DELETE', '/api/adb/qr', () => stopQrPairing())
  route('GET', '/api/adb/screenshot', ({ query }) => screenshot(query.get('serial')))
}

export const sockets = { '/ws/mirror': openMirror }

export const stop = () => closeAllMirrors()
