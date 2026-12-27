import { pathToFileURL } from 'node:url'

const loading = import(pathToFileURL(process.argv[2]))

process.on('disconnect', () => process.exit(0))
process.on('message', async ({ call, name, input, context }) => {
  try {
    const { tools } = await loading
    if (!Object.hasOwn(tools, name)) throw new Error(`No code for ${name}`)
    process.send({ call, value: (await tools[name](input, context)) ?? null })
  } catch (error) {
    process.send({ call, error: { message: error.message, status: error.status } })
  }
})
