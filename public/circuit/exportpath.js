export const trimFolder = folder => String(folder || '').trim().replace(/(?<=.)[\\/]+$/, '')

export const exportFolder = (folder, project, format, name) =>
  trimFolder(folder) === trimFolder(project) ? `${trimFolder(project)}/export/${format}` : `${trimFolder(folder).replace(/[\\/]$/, '')}/${name}-${format}`
