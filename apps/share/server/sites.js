const LOAD_SECONDS = 60
const NEXT_STEPS = 5
const STEP_SECONDS = 1
const LAST_SECONDS = 5
const named = (kind, name) => new RegExp(`^${kind} "${name}"(?! disabled)`)

export const PAGES = {
  youtube: {
    hosts: ['studio.youtube.com', 'www.youtube.com'],
    async fill(chrome, { title, text, tags }, { file, cover }, say) {
      await chrome.open('https://www.youtube.com/upload')
      await chrome.press('button select files', named('button', 'Select files'))
      say('Giving the video')
      await chrome.give(file)
      say('Writing the text')
      await chrome.write(title, 'field add a title', /^field "Add a title/, LOAD_SECONDS)
      await chrome.write(text, 'field tell viewers', /^field "Tell viewers/)
      if (cover) {
        say('Adding the thumbnail')
        await chrome.press('button upload file', named('button', 'Upload file'))
        await chrome.give(cover)
      }
      say('Setting AI content')
      await chrome.press('advanced settings', named('button', 'Show advanced settings'))
      await chrome.tick('radio ai was used', 'radio "Yes, AI was used"')
      if (tags) await chrome.write(tags, 'field tags', /^field "Tags"/)
      if (!await chrome.seek('radio made for kids', /^radio .*made for kids.* on\b/, 2)) return 'Answer "made for kids" in Chrome, then Next and Publish'
      for (let step = 0; step < NEXT_STEPS && !await chrome.seek('tab visibility', /^tab "Visibility" on/, STEP_SECONDS); step++) await chrome.press('button next', named('button', 'Next'))
      await chrome.need('radio public', /^radio "Public/, LAST_SECONDS)
      return 'Choose who can see it in Chrome and press Publish'
    }
  },
  facebook: {
    hosts: ['www.facebook.com'],
    async fill(chrome, { text }, { file, cover }, say) {
      await chrome.open('https://www.facebook.com/reels/create')
      await chrome.press('button add video', /^button "Add video/)
      say('Giving the video')
      await chrome.give(file)
      say('Writing the text')
      await chrome.write(text, 'field describe your reel', /^field "Describe your reel/, LOAD_SECONDS)
      if (cover) {
        say('Adding the thumbnail')
        await chrome.press('choose cover', named('button', 'Choose cover'))
        await chrome.press('button upload', named('button', 'Upload'))
        await chrome.give(cover)
      }
      await chrome.press('button next', named('button', 'Next'), LOAD_SECONDS)
      say('Setting AI content')
      await chrome.tick('add ai label', 'switch "Add AI label"')
      return 'Check it in Chrome and press Post'
    }
  },
  linkedin: {
    hosts: ['www.linkedin.com'],
    async fill(chrome, { text }, { file, cover }, say) {
      await chrome.open(`https://www.linkedin.com/feed/?${new URLSearchParams({ shareActive: 'true', text })}`)
      await chrome.press('choice media', named('choice', 'Media'))
      say('Giving the video')
      await chrome.give(file)
      await chrome.need('button next', named('button', 'Next'), LOAD_SECONDS)
      if (cover) {
        say('Adding the thumbnail')
        await chrome.press('check thumbnail', named('check', 'Thumbnail'))
        await chrome.press('add video thumbnail', named('button', 'Add video thumbnail'))
        await chrome.give(cover)
        await chrome.press('button add', named('button', 'Add'))
      }
      await chrome.press('button next', named('button', 'Next'))
      return 'Check it in Chrome and press Post'
    }
  }
}
