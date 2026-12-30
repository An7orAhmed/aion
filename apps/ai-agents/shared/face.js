export const MOUTHS = {
  listening: 'M20.5 30.5a3.5 2.6 0 1 0 7 0a3.5 2.6 0 1 0-7 0',
  calm: 'M19 30q5 4 10 0',
  happy: 'M17 28q7 9 14 0z',
  excited: 'M16 27.5q8 11 16 0z',
  proud: 'M18 29.5q6 5.5 12 0',
  curious: 'M21 30.5q3.5 1.5 6.5-1',
  thinking: 'M19.5 31q4.5-1.4 9 0',
  focused: 'M20 31h8',
  busy: 'M20 31h8',
  asking: 'M22 30a2 2.4 0 1 0 4 0a2 2.4 0 1 0-4 0',
  playful: 'M18 29q5.5 6 12-1',
  love: 'M18.5 29q5.5 6 11 0',
  surprised: 'M21.5 30.5a2.5 3.2 0 1 0 5 0a2.5 3.2 0 1 0-5 0',
  relieved: 'M19 30q5 4.5 10 0',
  worried: 'M19 32.5q5-4.5 10 0',
  tired: 'M20.5 31.5q3.5-1.5 7 0',
  sleepy: 'M21 31q3 1.6 6 0',
  offline: 'M20 31h8'
}

export const MOOD_LABELS = {
  listening: 'Listening',
  calm: 'Calm',
  happy: 'Happy',
  excited: 'Excited',
  proud: 'Proud',
  curious: 'Curious',
  thinking: 'Thinking',
  focused: 'Focused',
  busy: 'Working',
  asking: 'Need you',
  playful: 'Playful',
  love: 'Warm',
  surprised: 'Whoa',
  relieved: 'Relieved',
  worried: 'Worried',
  tired: 'Tired',
  sleepy: 'Sleepy',
  offline: 'Offline'
}

export const faceHtml = () => `<svg class="face" viewBox="0 0 48 48" aria-hidden="true">
  <ellipse class="face-ring" cx="24" cy="24" rx="21" ry="21" pathLength="100"/>
  <g class="face-look">
    <g class="face-cheeks"><ellipse cx="11.5" cy="27.5" rx="3.4" ry="2"/><ellipse cx="36.5" cy="27.5" rx="3.4" ry="2"/></g>
    <g class="face-brows"><path class="brow-l" d="M13.5 14.5q3.5-2 7 0"/><path class="brow-r" d="M27.5 14.5q3.5-2 7 0"/></g>
    <g class="face-eyes"><rect class="eye-l" x="15" y="17" width="5" height="8" rx="2.5"/><rect class="eye-r" x="28" y="17" width="5" height="8" rx="2.5"/></g>
    <g class="face-arcs"><path class="arc-l" d="M14.5 22q3-4.2 6 0"/><path class="arc-r" d="M27.5 22q3-4.2 6 0"/></g>
    <path class="face-mouth" d="${MOUTHS.calm}"/>
  </g>
  <g class="face-fx">
    <path class="fx-spark" d="M38 10.5l1.1 2.7 2.7 1.1-2.7 1.1-1.1 2.7-1.1-2.7-2.7-1.1 2.7-1.1z"/>
    <path class="fx-heart" d="M38 15.5c-1.8-1.6-3-2.6-3-4a1.6 1.6 0 0 1 3-.8 1.6 1.6 0 0 1 3 .8c0 1.4-1.2 2.4-3 4z"/>
    <path class="fx-zzz" d="M35.5 11.5h4.2l-4.2 4.2h4.2"/>
    <path class="fx-drop" d="M38 10.5c0 0 2.1 2.7 2.1 4.1a2.1 2.1 0 1 1-4.2 0c0-1.4 2.1-4.1 2.1-4.1z"/>
  </g>
</svg>`
