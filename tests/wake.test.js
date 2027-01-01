import { inHome } from './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { FAKE_CLAUDE, FAKE_MICROPHONE, fakeSpeech, says } from './fake-speech.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { chatCommand } from '../apps/ai-agents/shared/command.js'
import { isSameVoice, learnVoice } from '../apps/dictation/shared/likeness.js'
import { couldBeCall, isCalled, orderOf, splitNewChat } from '../apps/dictation/shared/wake.js'

const EVENTS = inHome('ear-events')
const LOG = inHome('ear-log')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const speech = Buffer.from(Int16Array.from({ length: 32000 }, (_, i) => i % 16000 < 9000 ? 9000 * Math.sin(i * 0.8) : 0).buffer).toString('base64')

test('knows its name, and what comes after it', () => {
  for (const text of ['Hey AION, open the page.', 'hey A.I.O.N.', 'OK AION', 'AION.']) assert.equal(isCalled(text), true, text)
  for (const text of ['Hey Ryan, how are you?', 'AION is good', 'I like AION', 'Hey everyone', '']) assert.equal(isCalled(text), false, text)
  for (const text of ['Hey Ion, open', 'K.A.I.O.N.', 'Hey, I am on']) assert.equal(couldBeCall(text), true, text)
  for (const text of ['', 'Hey Ryan, hello', 'And welcome to']) assert.equal(couldBeCall(text), false, text)
  for (const [said, order] of [
    ['Hey AION.', ''], ['Hey, I\'m on.', ''], ['K.A.I.O.N.', ''], ['হেই আইওন', ''],
    ['Hey Ion, open calculator.', 'open calculator.'], ['He A-O-N, Open Calculator', 'Open Calculator'], ['Hey I own, open the page', 'open the page'],
    ['হে আয়ন, ক্যালকুলেটর খোলো', 'ক্যালকুলেটর খোলো'], ['এআইওন সেটিংস খোলো', 'সেটিংস খোলো'], ['Open it', 'Open it']
  ]) assert.equal(orderOf(said), order.normalize('NFC'), said)
  assert.deepEqual(splitNewChat('New chat, water it'), { isNew: true, text: 'water it' })
  assert.equal(splitNewChat('new chats are slow').isNew, false)
})

test('chat commands only when nothing else is said', () => {
  for (const [name, list] of Object.entries({
    fresh: ['Fresh start.', 'start fresh', 'ফ্রেশ start করো', 'ফ্রেশ স্টার্ট দাও'],
    compact: ['Compact the chat', 'চ্যাট compact করো', 'কমপ্যাক্ট করো'],
    clear: ['Clear chat', 'chat ক্লিয়ার করো', 'clear the chat please']
  })) for (const text of list) assert.equal(chatCommand(text)?.name, name, text)
  for (const text of ['', 'chat', 'start', 'clear the garden', 'make the header compact', 'fresh flowers']) assert.equal(chatCommand(text), null, text)
})

test('keeps voices apart and refuses mixed lines', () => {
  const near = (...values) => values.map(value => value / Math.hypot(...values))
  const known = learnVoice([near(1, 0.1, 0), near(1, 0, 0.1), near(1, 0.1, 0.1)])
  assert.equal(isSameVoice(known, near(1, 0.3, 0)), true)
  assert.equal(isSameVoice(known, near(0.2, 1, 0)), false)
  assert.throws(() => learnVoice([near(1, 0, 0), near(0, 1, 0), near(0, 0, 1)]), /different voices/)
})

test('Hey AION in the page', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  fakeSpeech()
  fs.writeFileSync(inHome('.local/bin/claude'), FAKE_CLAUDE, { mode: 0o755 })
  fs.mkdirSync(inHome('Work/garden'), { recursive: true })
  const env = { AION_DESKTOP_HELPER: path.resolve('tests/desktop-helper.js'), AION_EAR_EVENTS: EVENTS, AION_EAR_LOG: LOG }
  const [aion, page] = await Promise.all([startAion(undefined, env), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const { run, go } = page
  const call = async (place, method = 'GET', body) => (await fetch(`${aion.url}/api/${place}`, { method, headers: { 'x-aion': '1' }, body: body && JSON.stringify(body) })).json()
  const has = selector => run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const see = (selector, what = selector) => until(() => has(selector), what)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const shot = async name => process.env.AION_SHOTS && fs.writeFileSync(`${process.env.AION_SHOTS}/${name}.png`, await page.shot())
  const hears = (event, more = {}) => fs.appendFileSync(EVENTS, `${JSON.stringify({ event, id: 1, sound: speech, isOver: false, ...more })}\n`)
  const answers = () => fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line).op) : []
  const order = async text => {
    says(`Hey AION, ${text}`)
    hears('head')
    hears('said')
    await see('.ch-voice[data-view=sending]', `the words: ${text}`)
  }
  let visit = 0
  const open = async (hash = '#/home') => {
    await go(`${aion.url}/?visit=${++visit}${hash}`)
    await see('.ch-fab')
    await run(FAKE_MICROPHONE)
    await run(`localStorage.setItem('aion.companion', JSON.stringify({ isQuiet: true, lastSeen: Date.now(), sessionStart: Date.now() }))`)
    await until(() => run('return document.documentElement.dataset.live === "on"'), 'the live line')
  }
  await call('workspace/pin', 'POST', { path: '~/Work/garden' })

  await t.test('is off until it is switched on in Settings', async () => {
    assert.match((await call('dictation/wake', 'POST', { on: true })).error, /Turn on Speak to AION/)
    await call('dictation', 'POST', { on: true })
    await until(async () => (await call('dictation')).on, 'dictation')
    assert.match((await call('dictation/wake', 'POST', { ownerOnly: true })).error, /Teach AION your voice/)
    await open('#/settings')
    await see('[data-act=wakeToggle][data-on=false]')
    assert.equal(await has('[data-act=wakeTeach]'), false)
    await click('[data-act=wakeToggle]')
    await see('[data-act=wakeToggle][data-on=true]')
    await see('[data-act=wakeTeach]')
    await until(async () => (await call('dictation')).wake.microphone === 'Fake', 'the listener')
    await run('document.querySelector("#dictationset").scrollIntoView({ block: "center" })')
    await shot('wake-settings')
  })

  await t.test('other talk is dropped', async () => {
    says('Hey Ryan, how are you?')
    hears('head')
    await until(() => answers().at(-1) === 'skip', 'the skip')
    assert.equal(await has('.chathead.talking'), false)
  })

  await t.test('an order starts a chat, Cancel stops it', async () => {
    await open()
    await order('water the garden')
    await shot('wake-order')
    await click('[data-voice=cancel]')
    await pause(1800)
    assert.deepEqual(await call('runs'), [])
    await order('water the garden')
    await until(async () => (await call('runs')).length === 1, 'the chat')
    assert.equal((await call('runs'))[0].title, 'water the garden')
  })

  await t.test('only the name: waits for the order', async () => {
    await open()
    says('Hey AION.')
    hears('head', { isOver: true })
    await see('.ch-voice[data-view=waiting]')
    assert.equal(answers().at(-1), 'next')
    await shot('wake-waiting')
    hears('none')
    await until(async () => !await has('.chathead.talking'), 'the end')
    says('Hey AION.')
    hears('head', { isOver: true })
    await see('.ch-voice[data-view=waiting]')
    says('open settings')
    hears('said')
    await until(() => run('return location.hash === "#/settings"'), 'the page')
  })

  await t.test('goes on in the open side chat, and its commands work there', async () => {
    const [{ id }] = await call('runs')
    await until(async () => !['running', 'queued'].includes((await call('runs'))[0].status), 'the end of the turn')
    await open()
    await run(`const { openRunDrawer } = await import('/apps/ai-agents/ui/runs.js'); await openRunDrawer('${id}')`)
    await see('.run-reply')
    await run('const real = window.fetch; window.sent = []; window.fetch = (place, options) => { if (String(place).endsWith("/reply")) { window.sent.push([place, JSON.parse(options.body).text]); return Promise.resolve(new Response("{}")) } return real(place, options) }')
    const sent = count => until(() => run(`return window.sent.length === ${count} && window.sent.at(-1)`), `reply ${count}`)
    await order('and check the roses')
    assert.deepEqual(await sent(1), [`/api/runs/${id}/reply`, 'and check the roses'])
    for (const [i, [said, command]] of [['fresh start', '/fresh'], ['compact the chat', '/compact'], ['clear chat', '/clear']].entries()) {
      await order(said)
      assert.equal((await sent(i + 2))[1], command)
    }
    assert.equal(await has('.run-reply'), true, 'the chat stays open')
    assert.equal((await call('runs')).length, 1)
    await order('new chat, paint the fence')
    await until(async () => (await call('runs')).length === 2, 'the new chat')
  })

  await t.test('an order is taken once', async () => {
    assert.deepEqual(await call('dictation/wake/take', 'POST', { id: 'gone' }), { ok: false })
  })

  await t.test('the button on Home keeps the microphone on and mutes cleanly', async () => {
    await open()
    const live = () => run('return Boolean(window.stream?.getTracks().some(({ readyState }) => readyState === "live"))')
    await see('.mic-hold[data-hold=off]')
    await see('.mic-mute[data-muted=false]')
    await shot('mic-idle')
    await click('.mic-hold')
    await see('.mic-hold[data-hold=on]')
    await shot('mic-hold')
    await run('window.first = window.stream')
    const talk = 'const { startTalk } = await import("/apps/dictation/ui/session.js"); const talk = startTalk({ onState() {}, onLevel() {}, onFull() {} }); await talk.ready'
    says('Hello there')
    assert.equal(await run(`${talk}; await new Promise(resolve => setTimeout(resolve, 600)); return (await talk.finish()).text`), 'Hello there')
    assert.deepEqual([await live(), await run('return window.stream === window.first')], [true, true], 'one microphone, still on')
    await run('window.stream.getTracks().forEach(track => { track.stop(); track.dispatchEvent(new Event("ended")) })')
    await until(async () => await live() && await has('.mic-hold[data-hold=on]'), 'the microphone is back')
    await click('.mic-hold')
    await see('.mic-hold[data-hold=off]')
    assert.equal(await live(), false, 'disconnect releases the microphone')
    await click('.mic-hold')
    await see('.mic-hold[data-hold=on]')
    await run(`${talk}; window.activeTalk = talk`)
    await click('.mic-mute')
    await see('.mic-mute[data-muted=true]')
    await see('.mic-hold[data-hold=off]')
    await pause(300)
    await shot('mic-muted')
    assert.equal(await live(), false, 'mute releases the microphone completely')
    assert.equal(await run('return window.activeTalk.state'), 'over', 'mute cancels active speech')
    await until(async () => (await call('dictation')).wake.microphone === '', 'Hey AION is quiet')
    assert.match(await run(`try { ${talk} } catch (error) { return error.message }`), /muted on Home/)
    await run('sessionStorage.setItem("aion.dictation.hold", "1")')
    await open('#/settings')
    await see('#dictationset [data-act=micMute]', 'Settings shows that it is muted')
    await run('document.querySelector("#dictationset").scrollIntoView({ block: "center" })')
    await shot('settings-muted')
    await click('#dictationset [data-act=micMute]')
    await until(async () => !await has('#dictationset [data-act=micMute]') && !(await call('dictation')).isMuted, 'unmuted in Settings')
    await call('dictation/mute', 'POST', { on: true })
    await see('#dictationset [data-act=micMute]', 'muted again, shown at once')
    await open()
    await see('.mic-mute[data-muted=true]')
    await see('.mic-hold[data-hold=off]')
    await pause(300)
    assert.equal(await live(), false, 'reload while muted never grabs the microphone')
    fs.writeFileSync(EVENTS, '')
    await click('.mic-mute')
    await see('.mic-mute[data-muted=false]')
    await see('.mic-hold[data-hold=off]')
    assert.equal(await live(), false, 'unmute stays idle without grabbing the microphone')
    await until(async () => (await call('dictation')).wake.microphone === 'Fake', 'Hey AION is back')
    await click('.mic-mute')
    await see('.mic-mute[data-muted=true]')
    await click('.mic-hold')
    await see('.mic-mute[data-muted=false]')
    await see('.mic-hold[data-hold=on]')
    assert.equal(await live(), true, 'hold from muted unmutes and connects')
    await click('.mic-hold')
    await see('.mic-hold[data-hold=off]')
    assert.equal(await live(), false)
  })

  await t.test('teaches the voice line by line', async () => {
    await open('#/settings')
    await see('[data-act=wakeTeach]')
    await run('const wait = window.setTimeout; window.setTimeout = (work, ms, ...more) => wait(work, ms === 3500 ? 150 : ms, ...more)')
    await run('const real = window.fetch; window.lines = []; window.fetch = (place, options) => { if (String(place).includes("/dictation/voice")) { window.lines.push(String(place)); return Promise.resolve(new Response(JSON.stringify({ isDone: String(place).endsWith("/4") }))) } return real(place, options) }')
    await click('[data-act=wakeTeach]')
    await see('.wake-line')
    const [before, chats] = [answers().length, (await call('runs')).length]
    says('Hey AION, water the roses')
    hears('head')
    hears('said')
    await until(() => answers().length > before, 'the answer to the taught line')
    await pause(1500)
    assert.deepEqual([answers().slice(before), (await call('runs')).length, await has('.chathead.talking')], [['skip'], chats, false], 'a taught line is no order')
    for (let line = 0; line < 5; line++) {
      await until(() => run(`return document.querySelectorAll(".wake-steps i.done").length === ${line} && Boolean(document.querySelector("[data-record]"))`), `line ${line}`)
      if (line === 2) await shot('wake-teach')
      await click('[data-record]')
    }
    await until(async () => !await has('.wake-teach'), 'the end')
    assert.equal(await run('return window.lines.length'), 6)
    await pause(3200)
    await order('water the roses')
    await click('[data-voice=cancel]')
  })

  await t.test('Stop in the menu bar switches it off', async () => {
    hears('stop')
    await until(async () => !(await call('dictation')).wake.on, 'off')
  })
})
