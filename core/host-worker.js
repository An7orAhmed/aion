import { pathToFileURL } from 'node:url'

const loading = import(pathToFileURL(process.argv[2]))

process.on('disconnect', () => process.exit(0))
process.on('message', async ({ call, part = 'tools', name, input, context }) => {
  try {
    const code = (await loading)[part]
    if (!code || !Object.hasOwn(code, name)) throw new Error(`No code for ${name}`)
    process.send({ call, value: (await code[name](input, context)) ?? null })
  } catch (error) {
    process.send({ call, error: { message: error.message, status: error.status } })
  }
})
