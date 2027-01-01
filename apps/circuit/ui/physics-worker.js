import { createBoardModel } from '../shared/physics/board.js'

let model = null
const commands = {
  build(input) {
    model = createBoardModel(input)
    return model.layout()
  },
  update({ sample, height }) {
    if (!model.update(sample)) return null
    return { ...model.layers(), ...(height && { field: model.magnetic(height) }) }
  },
  heat(environment) {
    const warm = model.warmUp(environment)
    if (!warm) return null
    const { heat, copperWatts, celsius } = warm
    const { found, temps } = model.findings(warm)
    return { max: heat.max, at: heat.at, watts: heat.power, copperWatts, celsius, grid: heat.grid, faces: { F: heat.face('F.Cu'), B: heat.face('B.Cu') }, found, temps: [...temps] }
  },
  resistance: () => model.resistance()
}

addEventListener('message', ({ data: { id, command, input } }) => {
  try {
    postMessage({ id, result: commands[command](input) })
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) })
  }
})
