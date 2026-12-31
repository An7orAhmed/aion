import { bareLink } from './time.js'

const oneLine = text => String(text || '').replace(/\s+/g, ' ').trim()
const marked = text => oneLine(text).replace(/[*_`~[\]|]/g, '\\$&')

function linesOf({ projects = [] }, all, write, bold) {
  return projects.map(id => all.find(item => item.id === id)).filter(Boolean).map(({ name, about, link, code }) => {
    const place = bareLink(link || code || '')
    return `- ${bold}${write(name)}${bold}${about ? `: ${write(about)}` : ''}${place ? ` (${write(place)})` : ''}`
  }).join('\n')
}

const joined = (text, title, lines) => lines ? `${text}\n\n${title}\n\n${lines}` : text
export const letterText = (letter, all = []) => joined(letter.text, '## Projects', linesOf(letter, all, marked, '**'))
export const letterPlain = (letter, all = []) => joined(letter.text, 'Projects', linesOf(letter, all, oneLine, ''))
