export const MOUTHS = {
  calm: 'M19 30q5 4 10 0',
  happy: 'M17 28q7 9 14 0z',
  busy: 'M20 31h8',
  asking: 'M22 30a2 2.4 0 1 0 4 0a2 2.4 0 1 0-4 0',
  worried: 'M19 32q5-4 10 0',
  sleepy: 'M21 31q3 1.6 6 0',
  offline: 'M20 31h8'
}

export const faceHtml = () => `<svg class="face" viewBox="0 0 48 48" aria-hidden="true">
  <ellipse class="face-ring" cx="24" cy="24" rx="21" ry="21" pathLength="100"/>
  <g class="face-look"><g class="face-eyes"><rect x="15" y="17" width="5" height="8" rx="2.5"/><rect x="28" y="17" width="5" height="8" rx="2.5"/></g><path class="face-mouth" d="${MOUTHS.calm}"/></g>
</svg>`
