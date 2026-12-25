export function startTask(task, design, options = {}) {
  const worker = new Worker(new URL('./task-worker.js', import.meta.url), { type: 'module' })
  let cancel
  const done = new Promise((resolve, reject) => {
    cancel = () => resolve(null)
    worker.onmessage = ({ data }) => resolve(data)
    worker.onerror = event => reject(new Error(event.message || 'Background task failed'))
    worker.postMessage({ task, design, options })
  }).finally(() => worker.terminate())
  return { task, done, cancel }
}
