export async function printPage(html, title) {
  document.getElementById('printout')?.remove()
  const sheet = Object.assign(document.createElement('div'), { id: 'printout', innerHTML: html })
  const pageTitle = document.title
  const clean = () => {
    removeEventListener('afterprint', clean)
    document.documentElement.classList.remove('is-printing')
    document.title = pageTitle
    sheet.remove()
  }
  const pictures = [...sheet.querySelectorAll('img')]
  for (const picture of pictures) picture.loading = 'eager'
  document.body.append(sheet)
  await Promise.all(pictures.map(picture => picture.decode().catch(() => {})))
  document.documentElement.classList.add('is-printing')
  if (title) document.title = title
  addEventListener('afterprint', clean)
  try {
    await window.print()
  } catch {
    clean()
    throw new Error('Printing needs the newest AION app')
  }
}
