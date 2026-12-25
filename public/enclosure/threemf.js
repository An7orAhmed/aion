const TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
const RELS = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})

const crc32 = bytes => {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const deflate = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())

async function zip(files) {
  const encoder = new TextEncoder()
  const chunks = []
  const directory = []
  let offset = 0
  const record = (signature, size, fields) => {
    const view = new DataView(new ArrayBuffer(size))
    view.setUint32(0, signature, true)
    for (const [at, bytes, value] of fields) bytes === 4 ? view.setUint32(at, value, true) : view.setUint16(at, value, true)
    return new Uint8Array(view.buffer)
  }
  for (const [path, text] of files) {
    const name = encoder.encode(path)
    const raw = encoder.encode(text)
    const packed = await deflate(raw)
    const shared = at => [[at, 2, 20], [at + 4, 2, 8], [at + 8, 2, 0x21], [at + 10, 4, crc32(raw)], [at + 14, 4, packed.length], [at + 18, 4, raw.length], [at + 22, 2, name.length]]
    chunks.push(record(0x04034b50, 30, shared(4)), name, packed)
    directory.push(record(0x02014b50, 46, [[4, 2, 20], ...shared(6), [42, 4, offset]]), name)
    offset += 30 + name.length + packed.length
  }
  const size = directory.reduce((sum, chunk) => sum + chunk.length, 0)
  const end = record(0x06054b50, 22, [[8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, offset]])
  return new Uint8Array(await new Blob([...chunks, ...directory, end]).arrayBuffer())
}

const xml = text => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
const short = value => String(Math.round(value * 1e5) / 1e5)

export function toThreeMf(plated, title) {
  const colors = plated.map(({ name, color }) => `<base name="${xml(name)}" displaycolor="${color.toUpperCase()}"/>`).join('')
  const objects = plated.map(({ name, positions, triangles }, index) => {
    const vertices = []
    for (let i = 0; i < positions.length; i += 3) vertices.push(`<vertex x="${short(positions[i])}" y="${short(positions[i + 1])}" z="${short(positions[i + 2])}"/>`)
    const faces = []
    for (let i = 0; i < triangles.length; i += 3) faces.push(`<triangle v1="${triangles[i]}" v2="${triangles[i + 1]}" v3="${triangles[i + 2]}"/>`)
    return `<object id="${index + 2}" name="${xml(name)}" type="model" pid="1" pindex="${index}"><mesh><vertices>${vertices.join('')}</vertices><triangles>${faces.join('')}</triangles></mesh></object>`
  }).join('')
  const items = plated.map(({ spot }, index) => `<item objectid="${index + 2}" transform="1 0 0 0 1 0 0 0 1 ${short(spot[0])} ${short(spot[1])} 0"/>`).join('')
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${xml(title)}</metadata><resources><basematerials id="1">${colors}</basematerials>${objects}</resources><build>${items}</build></model>`
  return zip([['[Content_Types].xml', TYPES], ['_rels/.rels', RELS], ['3D/3dmodel.model', model]])
}
