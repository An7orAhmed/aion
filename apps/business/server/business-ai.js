import crypto from 'node:crypto'
import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from '../../../core/files.js'
import { withSpokenNote } from '../../dictation/shared/note.js'
import { askAI } from '../../ai-agents/server/askai.js'
import {
  DEFAULT_CONFIG,
  getBusiness,
  saveConfig,
  saveChannel,
  saveProduct,
  saveKpi,
  saveTask,
  savePost,
  saveCampaign,
  saveTemplate,
  saveSupplier,
  isPublicHttpUrl,
  fetchSnippet
} from './business.js'

const BIZ_DIR = path.join(DATA_DIR, 'business')
const CHAT_FILE = path.join(BIZ_DIR, 'ai-chat.json')
const MEMORY_FILE = path.join(BIZ_DIR, 'ai-memory.json')
const MAX_THREADS = 30
const MAX_MESSAGES = 60

const uid = () => crypto.randomBytes(6).toString('hex')
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max)
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)

export const DEFAULT_MEMORY = {
  industry: '',
  businessModel: '',
  targetAudience: '',
  usp: '',
  brandTone: '',
  location: '',
  stage: '',
  competitors: [],
  keywords: [],
  scopeIdeas: [],
  notes: [],
  updatedAt: null
}

const VALID_MODES = new Set(['auto', 'setup', 'keywords', 'competitors', 'scope', 'brief'])
const VALID_ACTION_TYPES = new Set(['config', 'product', 'kpi', 'task', 'channel', 'post', 'campaign', 'template', 'supplier', 'memory'])

const readChatStore = async () => {
  const saved = await readJson(CHAT_FILE, null)
  return { threads: Array.isArray(saved?.threads) ? saved.threads : [] }
}

const writeChatStore = store => {
  const trimmed = {
    threads: (store.threads || [])
      .slice(0, MAX_THREADS)
      .map(t => ({ ...t, messages: (t.messages || []).slice(-MAX_MESSAGES) }))
  }
  return atomicWrite(CHAT_FILE, JSON.stringify(trimmed, null, 2))
}

function normalizeCompetitors(list) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const obj = typeof item === 'string' ? { name: item } : item
    const name = str(obj?.name || obj?.url, 120)
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      name,
      url: str(obj?.url, 240),
      notes: str(obj?.notes, 400)
    })
    if (out.length >= 25) break
  }
  return out
}

function normalizeKeywords(list) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const obj = typeof item === 'string' ? { term: item } : item
    const term = str(obj?.term || obj?.keyword, 120)
    if (!term) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      term,
      intent: str(obj?.intent, 40),
      priority: str(obj?.priority, 20),
      notes: str(obj?.notes, 240)
    })
    if (out.length >= 60) break
  }
  return out
}

function normalizeStrings(list, maxItems = 30, maxLen = 280) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    const val = str(item, maxLen)
    if (!val) continue
    const key = val.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(val)
    if (out.length >= maxItems) break
  }
  return out
}

export async function getAiMemory() {
  const saved = await readJson(MEMORY_FILE, null)
  return {
    ...DEFAULT_MEMORY,
    ...(saved || {}),
    competitors: normalizeCompetitors(saved?.competitors),
    keywords: normalizeKeywords(saved?.keywords),
    scopeIdeas: normalizeStrings(saved?.scopeIdeas, 25, 300),
    notes: normalizeStrings(saved?.notes, 40, 300)
  }
}

export async function saveAiMemory(body = {}) {
  const cur = await getAiMemory()
  const next = {
    industry: body.industry !== undefined ? str(body.industry, 140) : cur.industry,
    businessModel: body.businessModel !== undefined ? str(body.businessModel, 140) : cur.businessModel,
    targetAudience: body.targetAudience !== undefined ? str(body.targetAudience, 300) : cur.targetAudience,
    usp: body.usp !== undefined ? str(body.usp, 300) : cur.usp,
    brandTone: body.brandTone !== undefined ? str(body.brandTone, 140) : cur.brandTone,
    location: body.location !== undefined ? str(body.location, 140) : cur.location,
    stage: body.stage !== undefined ? str(body.stage, 80) : cur.stage,
    competitors: body.competitors !== undefined ? normalizeCompetitors(body.competitors) : cur.competitors,
    keywords: body.keywords !== undefined ? normalizeKeywords(body.keywords) : cur.keywords,
    scopeIdeas: body.scopeIdeas !== undefined ? normalizeStrings(body.scopeIdeas, 25, 300) : cur.scopeIdeas,
    notes: body.notes !== undefined ? normalizeStrings(body.notes, 40, 300) : cur.notes,
    updatedAt: Date.now()
  }
  await atomicWrite(MEMORY_FILE, JSON.stringify(next, null, 2))
  return next
}

async function mergeAiMemory(patch = {}) {
  if (!patch || typeof patch !== 'object') return null
  const cur = await getAiMemory()
  let changed = false
  const next = { ...cur }
  for (const field of ['industry', 'businessModel', 'targetAudience', 'usp', 'brandTone', 'location', 'stage']) {
    const val = str(patch[field], 300)
    if (val && val !== cur[field]) {
      next[field] = val
      changed = true
    }
  }
  if (Array.isArray(patch.competitors) && patch.competitors.length) {
    const merged = normalizeCompetitors([...cur.competitors, ...patch.competitors])
    if (merged.length !== cur.competitors.length) {
      next.competitors = merged
      changed = true
    }
  }
  if (Array.isArray(patch.keywords) && patch.keywords.length) {
    const merged = normalizeKeywords([...cur.keywords, ...patch.keywords])
    if (merged.length !== cur.keywords.length) {
      next.keywords = merged
      changed = true
    }
  }
  if (Array.isArray(patch.scopeIdeas) && patch.scopeIdeas.length) {
    const merged = normalizeStrings([...cur.scopeIdeas, ...patch.scopeIdeas], 25, 300)
    if (merged.length !== cur.scopeIdeas.length) {
      next.scopeIdeas = merged
      changed = true
    }
  }
  if (Array.isArray(patch.notes) && patch.notes.length) {
    const merged = normalizeStrings([...cur.notes, ...patch.notes], 40, 300)
    if (merged.length !== cur.notes.length) {
      next.notes = merged
      changed = true
    }
  }
  if (!changed) return null
  next.updatedAt = Date.now()
  await atomicWrite(MEMORY_FILE, JSON.stringify(next, null, 2))
  return next
}

export function computeSetupStatus(biz, memory) {
  const cfg = biz.config || DEFAULT_CONFIG
  const items = [
    { id: 'profile', label: 'Business Profile', done: Boolean(cfg.name && cfg.name !== DEFAULT_CONFIG.name && (cfg.tagline || cfg.phone || cfg.email || cfg.website)) },
    { id: 'memory', label: 'Niche & Audience', done: Boolean(memory.industry || memory.targetAudience || memory.usp) },
    { id: 'channels', label: 'Sales Channels', done: biz.channels.some(c => c.url || c.handle || c.integration?.status === 'connected') },
    { id: 'products', label: 'Product Catalog', done: biz.products.length > 0 },
    { id: 'kpis', label: 'Goals & KPIs', done: biz.kpis.length > 0 },
    { id: 'ops', label: 'Ops / Marketing', done: biz.tasks.length > 0 || biz.marketing.posts.length > 0 || biz.marketing.campaigns.length > 0 }
  ]
  const done = items.filter(x => x.done).length
  return { items, done, total: items.length, pct: Math.round((done / items.length) * 100) }
}

export async function getBusinessChatState() {
  const [store, memory, biz] = await Promise.all([readChatStore(), getAiMemory(), getBusiness(30)])
  const setup = computeSetupStatus(biz, memory)
  return { threads: store.threads, memory, setup }
}

export async function createChatThread(body = {}) {
  const store = await readChatStore()
  const mode = VALID_MODES.has(body.mode) ? body.mode : 'auto'
  const thread = {
    id: uid(),
    title: str(body.title, 80) || 'New Business Chat',
    mode,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: []
  }
  store.threads.unshift(thread)
  await writeChatStore(store)
  return thread
}

export async function deleteChatThread(id) {
  const store = await readChatStore()
  store.threads = store.threads.filter(t => t.id !== id)
  await writeChatStore(store)
  return { ok: true }
}

async function fetchSuggestQuery(query) {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 4000)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'Mozilla/5.0 AION/1.0' } })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data?.[1]) ? data[1].map(x => str(x, 120)).filter(Boolean) : []
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

async function researchKeywords(seed, regionHint = '') {
  const clean = str(seed, 100)
  if (!clean) return null
  const queries = [
    clean,
    `best ${clean}`,
    `${clean} price`,
    regionHint ? `${clean} ${regionHint}` : `${clean} online`,
    `how to ${clean}`
  ]
  const batches = await Promise.all(queries.map(fetchSuggestQuery))
  const seen = new Set()
  const suggestions = []
  for (const list of batches) {
    for (const term of list) {
      const k = term.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      suggestions.push(term)
      if (suggestions.length >= 40) break
    }
    if (suggestions.length >= 40) break
  }
  return { seed: clean, suggestions }
}

const stripHtml = html => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/\s+/g, ' ')
  .trim()

const pickMeta = (html, key) => {
  const rx = new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i')
  const rx2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${key}["']`, 'i')
  return str((html.match(rx)?.[1] || html.match(rx2)?.[1] || '').replace(/&amp;/g, '&'), 300)
}

async function analyzeCompetitorSite(rawUrl) {
  const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`
  if (!isPublicHttpUrl(normalized)) return { url: rawUrl, ok: false, error: 'Invalid public URL' }
  const res = await fetchSnippet(normalized, 6000, 180000)
  if (!res.ok || !res.html) return { url: normalized, ok: false, error: res.error || `HTTP ${res.status}` }
  const title = str(res.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' '), 160)
  const desc = pickMeta(res.html, 'description') || pickMeta(res.html, 'og:description')
  const headings = [...res.html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)]
    .map(m => stripHtml(m[1]).slice(0, 100))
    .filter(Boolean)
    .slice(0, 10)
  const text = stripHtml(res.html)
  const prices = [...new Set((text.match(/(?:৳|\$|€|£|BDT|USD|TK\.?)\s?\d[\d,]*(?:\.\d{1,2})?/gi) || []).slice(0, 10))]
  return {
    url: normalized,
    ok: true,
    title,
    description: desc,
    headings,
    prices,
    excerpt: text.slice(0, 1100)
  }
}

function extractUrls(text, extra = []) {
  const found = [
    ...(Array.isArray(extra) ? extra : []),
    ...(String(text || '').match(/https?:\/\/[^\s)>,\]"']+/gi) || [])
  ]
  const out = []
  const seen = new Set()
  for (const raw of found) {
    const clean = String(raw || '').trim().replace(/[.,;!?]+$/, '')
    if (!clean || seen.has(clean.toLowerCase()) || !isPublicHttpUrl(clean)) continue
    seen.add(clean.toLowerCase())
    out.push(clean)
    if (out.length >= 3) break
  }
  return out
}

function detectMode(requestedMode, text) {
  if (requestedMode && requestedMode !== 'auto' && VALID_MODES.has(requestedMode)) return requestedMode
  const t = text.toLowerCase()
  if (/\b(keyword|seo|search volume|long[- ]?tail|hashtag|ranking)\b/.test(t)) return 'keywords'
  if (/\b(competitor|rival|vs\b|compare|benchmark|swot|market share)\b/.test(t)) return 'competitors'
  if (/\b(setup|set up|onboard|configure|get started|start my business)\b/.test(t)) return 'setup'
  if (/\b(scope|expand|expansion|scale|new revenue|niche|pivot|roadmap|business model|bundle|upsell|wholesale|b2b)\b/.test(t)) return 'scope'
  if (/\b(brief|health|summary|snapshot|how am i doing|daily check)\b/.test(t)) return 'brief'
  return 'auto'
}

function inferKeywordSeed(text, biz, memory) {
  const quoted = text.match(/["']([^"']{2,80})["']/)?.[1]
  if (quoted) return quoted
  const forMatch = text.match(/(?:keywords?\s+(?:for|about|on|around)|research\s+(?:for|on))\s+([a-zA-Z0-9\s&-]{2,60})/i)?.[1]
  if (forMatch) return forMatch.replace(/\b(in|and|my|for|the)\s*$/i, '').trim()
  if (biz.products.length) return biz.products[0].name
  if (memory.industry) return memory.industry
  if (biz.config.name && biz.config.name !== DEFAULT_CONFIG.name) return biz.config.name
  return ''
}

function buildBusinessContext(biz30, bizAll, memory, setup) {
  const cfg = biz30.config
  const sym = cfg.symbol || '৳'
  const s30 = biz30.summary
  const sAll = bizAll.summary
  const money = n => `${sym}${Math.round(Number(n) || 0).toLocaleString()}`

  const channelsText = biz30.channels.map(c => {
    const st = s30.byChannel.find(x => x.id === c.id) || { revenue: 0, orders: 0, openTickets: 0 }
    return `- ${c.name} (${c.id}, ${c.kind}): ${c.integration?.status || 'not_connected'}${c.handle ? `, handle: ${c.handle}` : ''}${c.url ? `, url: ${c.url}` : ''}, 30d rev ${money(st.revenue)} (${st.orders} orders), fee ${c.commission || 0}%`
  }).join('\n')

  const productsText = biz30.products.length
    ? biz30.products.slice(0, 20).map(p => {
        const margin = p.price > 0 ? Math.round(((p.price - p.cost) / p.price) * 100) : 0
        return `- ${p.name} [${p.category || 'General'}]: price ${money(p.price)}, cost ${money(p.cost)} (${margin}% margin), stock ${p.stock} (low <= ${p.lowStock})`
      }).join('\n')
    : '- None added yet'

  const kpisText = biz30.kpis.length
    ? biz30.kpis.map(k => `- ${k.name} (${k.category}, ${k.period}): ${k.current}/${k.target} ${k.unit || ''}`).join('\n')
    : '- None set yet'

  const openTasks = biz30.tasks.filter(t => !t.done).slice(0, 12)
  const tasksText = openTasks.length ? openTasks.map(t => `- ${t.text}`).join('\n') : '- None'

  const campaignsText = biz30.marketing.campaigns.length
    ? biz30.marketing.campaigns.slice(0, 8).map(c => `- ${c.name} (${c.channel}, ${c.status}): spend ${money(c.spent)}/${money(c.budget)}, rev ${money(c.revenue)}`).join('\n')
    : '- None'

  const openTickets = biz30.support.tickets.filter(t => t.status !== 'resolved').slice(0, 6)
  const ticketsText = openTickets.length
    ? openTickets.map(t => `- [${t.channel}/${t.priority}] ${t.subject}`).join('\n')
    : '- None'

  const memParts = [
    memory.industry && `Industry/Niche: ${memory.industry}`,
    memory.businessModel && `Business Model: ${memory.businessModel}`,
    memory.targetAudience && `Target Audience: ${memory.targetAudience}`,
    memory.usp && `USP / Edge: ${memory.usp}`,
    memory.brandTone && `Brand Tone: ${memory.brandTone}`,
    memory.location && `Market/Location: ${memory.location}`,
    memory.stage && `Stage: ${memory.stage}`,
    memory.competitors.length && `Tracked Competitors: ${memory.competitors.map(c => `${c.name}${c.url ? ` (${c.url})` : ''}${c.notes ? ` — ${c.notes}` : ''}`).join('; ')}`,
    memory.keywords.length && `Tracked Keywords: ${memory.keywords.slice(0, 20).map(k => k.term + (k.intent ? ` [${k.intent}]` : '')).join(', ')}`,
    memory.scopeIdeas.length && `Scope/Growth Ideas: ${memory.scopeIdeas.join('; ')}`,
    memory.notes.length && `Notes: ${memory.notes.join(' | ')}`
  ].filter(Boolean)

  return `## LIVE BUSINESS DATA IN AION
Profile: "${cfg.name}"${cfg.tagline ? ` — ${cfg.tagline}` : ''} | Currency: ${cfg.currency} (${sym}) | Website: ${cfg.website || 'not set'} | Phone: ${cfg.phone || 'not set'} | Address: ${cfg.address || 'not set'} | Tax: ${cfg.taxRate || 0}%
Setup Progress: ${setup.done}/${setup.total} (${setup.pct}%) — Missing: ${setup.items.filter(x => !x.done).map(x => x.label).join(', ') || 'All core areas started!'}

30-Day Performance:
- Revenue: ${money(s30.revenue)} | Gross Profit: ${money(s30.grossProfit)} | Net Profit: ${money(s30.netProfit)} (${Math.round(s30.margin * 100)}% margin)
- Orders: ${s30.orders} | AOV: ${money(s30.aov)} | Pending ship: ${s30.pendingShipCount} | Fulfillment: ${Math.round(s30.fulfillmentRate * 100)}%
- Cash Collected: ${money(s30.collected)} | COD/Daraz pending: ${money(s30.pendingSettlement)} | Receivables: ${money(s30.customerDue)} | Payables: ${money(s30.supplierDue)}
- Unpaid Invoices: ${s30.unpaidInvoices} (${money(s30.unpaidTotal)}) | Ad Spend: ${money(s30.adSpend)} (ROAS ${s30.roas.toFixed(2)}x)
- All-Time Totals: ${money(sAll.revenue)} revenue, ${sAll.orders} orders, ${biz30.customers.length} customers (${Math.round(sAll.repeatRate * 100)}% repeat), ${biz30.suppliers.length} suppliers

Channels (${biz30.channels.length}):
${channelsText}

Products (${biz30.products.length} total, ${s30.lowStockCount} low stock):
${productsText}

KPIs & Goals:
${kpisText}

Marketing Campaigns (${biz30.marketing.posts.length} posts, ${s30.scheduledPostsCount} scheduled):
${campaignsText}

Open Support Tickets (${s30.openTicketsCount}):
${ticketsText}

Open Ops Tasks:
${tasksText}

## PERSISTENT BUSINESS MEMORY
${memParts.length ? memParts.join('\n') : '(No strategic memory saved yet — learn from the user and save key facts via a memory action!)'}`
}

function modeInstructions(mode) {
  if (mode === 'setup') {
    return `FOCUS MODE: Interactive Business Setup in AION.
Guide the user step-by-step to set up their business in AION. Look at what is missing in Setup Progress.
If the user already gave business details (name, niche, products, channels, goals), immediately propose ready-to-apply actions in a \`\`\`biz-actions\`\`\` block AND ask 2–3 focused follow-up questions for the next setup step.
If they haven't shared details yet, welcome them warmly, briefly show what's left to set up, and ask 3 quick, concrete questions (what they sell, target market/channels, and first goal).`
  }
  if (mode === 'keywords') {
    return `FOCUS MODE: Keyword Research & SEO/Marketplace Discovery.
Deliver an actionable keyword research report using any LIVE KEYWORD SUGGESTIONS provided plus your domain expertise:
1. Group keywords into a clean Markdown table with columns: Keyword | Intent (Transactional/Commercial/Informational/Local) | Priority (High/Med/Low) | Best Channel (Website SEO / Daraz / Facebook / YouTube).
2. Recommend 3 high-converting product titles or content hooks using the top keywords.
3. Propose a \`memory\` action to save the best keywords, and optionally \`post\` or \`task\` actions to execute on them.`
  }
  if (mode === 'competitors') {
    return `FOCUS MODE: Competitor Analysis & Positioning.
Deliver a sharp, practical competitor analysis using any LIVE COMPETITOR SITE DATA provided plus market context:
1. Comparison table (Competitor | Positioning & Offer | Strengths | Weaknesses / Gaps).
2. Pricing, product, and messaging opportunities where this business can win.
3. Concrete 7-day counter-moves.
4. Propose a \`memory\` action to save analyzed competitors and \`task\`/\`kpi\` actions if useful.`
  }
  if (mode === 'scope') {
    return `FOCUS MODE: Business Scope, Revenue Expansion & Growth Strategy.
Analyze the live business data and memory to uncover untapped business scope:
1. 3–5 concrete expansion opportunities (new product lines/bundles, B2B/wholesale, digital/recurring add-ons, untapped channels, pricing tiers).
2. Rank them by Effort vs Impact with realistic revenue potential in the business's currency.
3. Give a focused 30/60/90-day growth roadmap.
4. Propose \`memory\` (scopeIdeas), \`kpi\`, and \`task\` actions to lock in the best ideas.`
  }
  if (mode === 'brief') {
    return `FOCUS MODE: Business Health Check & Daily Priorities.
Give a crisp, executive health check grounded in the live numbers:
1. Health snapshot (revenue, margins, cashflow, bottlenecks, stock/fulfillment/support alerts).
2. Top 3 concrete actions for today with expected impact.
3. Offer 1–2 smart follow-up directions the user can ask next.`
  }
  return `FOCUS MODE: Full-Spectrum Business Co-Pilot.
Answer the user's request directly using their live AION data and Business Memory. Proactively spot opportunities, risks, or missing setup pieces when relevant.`
}

const ACTION_SCHEMA_PROMPT = `## INTERACTIVE WORKSPACE ACTIONS
Whenever you learn new strategic facts about the business OR recommend concrete items to add/configure in AION (profile, products, channels, KPIs, tasks, marketing posts/campaigns, support templates, suppliers), append ONE fenced \`\`\`biz-actions\`\`\` JSON array at the very end of your response. Keep it valid JSON only inside the fence.
Allowed action objects:
- {"type":"memory","label":"Update business memory","data":{"industry":"","businessModel":"","targetAudience":"","usp":"","brandTone":"","location":"","stage":"","competitors":[{"name":"","url":"","notes":""}],"keywords":[{"term":"","intent":"","priority":"","notes":""}],"scopeIdeas":[""],"notes":[""]}} (only include fields with new info; auto-saved to Business Memory)
- {"type":"config","label":"Update business profile","data":{"name":"","tagline":"","website":"","phone":"","email":"","address":"","currency":"","symbol":""}}
- {"type":"channel","label":"Configure channel","data":{"id":"facebook|daraz|instagram|linkedin|website|youtube|shop","name":"","handle":"","url":"","commission":0,"notes":""}}
- {"type":"product","label":"Add product: ...","data":{"name":"","sku":"","category":"","price":0,"cost":0,"stock":0,"lowStock":5,"unit":"pcs"}}
- {"type":"kpi","label":"Add KPI: ...","data":{"name":"","category":"Sales|Growth|Marketing|Operations|Finance","channel":"all","period":"monthly","unit":"","current":0,"target":100,"notes":""}}
- {"type":"task","label":"Add task: ...","data":{"text":""}}
- {"type":"post","label":"Draft post: ...","data":{"title":"","channel":"facebook","kind":"post","caption":"","status":"draft"}}
- {"type":"campaign","label":"Create campaign: ...","data":{"name":"","channel":"facebook","budget":0,"status":"planned","notes":""}}
- {"type":"template","label":"Add reply template: ...","data":{"title":"","body":""}}
- {"type":"supplier","label":"Add supplier: ...","data":{"name":"","phone":"","notes":""}}

Rules:
- Only emit actions that directly help the user based on this turn (0 to 6 actions). Do not invent fake sales or overwrite existing config unless the user asked or provided real info.
- Keep your main prose crisp, structured in clean Markdown, practical, and tailored to a solo/growing business.`

function parseActions(rawText) {
  const src = String(rawText || '')
  const rx = /```(?:biz-actions|biz_actions)\s*([\s\S]*?)```/i
  const match = src.match(rx)
  if (!match) return { text: src.trim(), actions: [], memoryPatch: null }
  const cleanText = src.replace(rx, '').trim()
  let parsed = []
  try {
    const obj = JSON.parse(match[1].trim())
    parsed = Array.isArray(obj) ? obj : Array.isArray(obj?.actions) ? obj.actions : []
  } catch {
    return { text: cleanText || src.trim(), actions: [], memoryPatch: null }
  }
  const actions = []
  let memoryPatch = null
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const type = str(item.type, 30).toLowerCase()
    if (!VALID_ACTION_TYPES.has(type)) continue
    const data = item.data && typeof item.data === 'object' ? item.data : {}
    if (type === 'memory') {
      memoryPatch = memoryPatch ? {
        ...memoryPatch,
        ...data,
        competitors: [...(memoryPatch.competitors || []), ...(data.competitors || [])],
        keywords: [...(memoryPatch.keywords || []), ...(data.keywords || [])],
        scopeIdeas: [...(memoryPatch.scopeIdeas || []), ...(data.scopeIdeas || [])],
        notes: [...(memoryPatch.notes || []), ...(data.notes || [])]
      } : data
      continue
    }
    actions.push({
      id: uid(),
      type,
      label: str(item.label, 120) || `Apply ${type}`,
      data,
      applied: false
    })
    if (actions.length >= 10) break
  }
  return { text: cleanText, actions, memoryPatch }
}

async function executeAction(action) {
  const d = action.data || {}
  if (action.type === 'config') {
    const clean = {}
    for (const k of ['name', 'tagline', 'phone', 'email', 'address', 'website', 'currency', 'symbol', 'invoicePrefix']) {
      if (d[k] !== undefined && String(d[k]).trim() !== '') clean[k] = d[k]
    }
    if (d.taxRate !== undefined) clean.taxRate = num(d.taxRate, 0)
    return saveConfig(clean)
  }
  if (action.type === 'channel') return saveChannel(d)
  if (action.type === 'product') return saveProduct(d)
  if (action.type === 'kpi') return saveKpi(d)
  if (action.type === 'task') return saveTask(d)
  if (action.type === 'post') return savePost(d)
  if (action.type === 'campaign') return saveCampaign(d)
  if (action.type === 'template') return saveTemplate(d)
  if (action.type === 'supplier') return saveSupplier(d)
  if (action.type === 'memory') return mergeAiMemory(d)
  throw httpError(400, `Unsupported action type: ${action.type}`)
}

export async function sendBusinessChat(body = {}) {
  const text = str(body.message, 4000)
  if (!text) throw httpError(400, 'Type a message')
  const requestedMode = VALID_MODES.has(body.mode) ? body.mode : 'auto'
  const effectiveMode = detectMode(requestedMode, text)

  const [store, memory, biz30, bizAll] = await Promise.all([
    readChatStore(),
    getAiMemory(),
    getBusiness(30),
    getBusiness('all')
  ])

  let thread = body.threadId ? store.threads.find(t => t.id === body.threadId) : null
  if (!thread) {
    thread = {
      id: uid(),
      title: text.slice(0, 56),
      mode: effectiveMode,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    }
    store.threads.unshift(thread)
  } else if (thread.messages.length === 0 && (thread.title === 'New Business Chat' || !thread.title)) {
    thread.title = text.slice(0, 56)
  }

  const userMsg = {
    id: uid(),
    role: 'user',
    text,
    mode: effectiveMode,
    at: Date.now()
  }
  thread.messages.push(userMsg)
  thread.updatedAt = Date.now()

  // Gather live research when relevant
  const research = {}
  const urls = extractUrls(text, body.urls)
  const regionHint = memory.location || (biz30.config.currency === 'BDT' ? 'bangladesh' : '')

  const tasks = []
  if (effectiveMode === 'keywords' || body.seed) {
    const seed = str(body.seed, 100) || inferKeywordSeed(text, biz30, memory)
    if (seed) {
      tasks.push(researchKeywords(seed, regionHint).then(r => { if (r?.suggestions?.length) research.keywords = r }))
    }
  }
  if (urls.length && (effectiveMode === 'competitors' || effectiveMode === 'auto' || effectiveMode === 'scope')) {
    tasks.push(Promise.all(urls.map(analyzeCompetitorSite)).then(sites => {
      if (sites.length) research.sites = sites
    }))
  }
  if (tasks.length) await Promise.all(tasks)

  const setup = computeSetupStatus(biz30, memory)
  const bizContext = buildBusinessContext(biz30, bizAll, memory, setup)

  const researchBlocks = []
  if (research.keywords?.suggestions?.length) {
    researchBlocks.push(`## LIVE KEYWORD SUGGESTIONS (Google Autocomplete for "${research.keywords.seed}")\n${research.keywords.suggestions.map(k => `- ${k}`).join('\n')}`)
  }
  if (research.sites?.length) {
    researchBlocks.push(`## LIVE COMPETITOR WEBSITE DATA\n${research.sites.map(s => s.ok
      ? `### ${s.url}\nTitle: ${s.title || '(none)'}\nDescription: ${s.description || '(none)'}\nHeadings: ${s.headings.join(' | ') || '(none)'}\nPrices found: ${s.prices.join(', ') || '(none)'}\nExcerpt: ${s.excerpt}`
      : `### ${s.url}\nFetch failed: ${s.error}`).join('\n\n')}`)
  }

  const history = thread.messages.slice(-11, -1).map(m => `${m.role === 'user' ? 'User' : 'AION'}: ${m.text.slice(0, 1200)}`).join('\n\n')

  const prompt = `You are AION, the dedicated AI Business Advisor & Growth Co-Pilot for "${biz30.config.name}".
You know everything about this business from its live workspace data and persistent Business Memory, and you help the founder set up their business interactively, run keyword research, analyze competitors, discover new business scope, and make sharper daily decisions.

${bizContext}

${researchBlocks.join('\n\n')}

${modeInstructions(effectiveMode)}

${ACTION_SCHEMA_PROMPT}

${history ? `## RECENT CONVERSATION\n${history}\n` : ''}
## USER MESSAGE
${withSpokenNote(text, body.spoken)}`

  const rawReply = await askAI(prompt, { task: 'business' })
  const { text: cleanReply, actions, memoryPatch } = parseActions(rawReply)

  let updatedMemory = memory
  let memoryUpdated = false
  if (memoryPatch) {
    const merged = await mergeAiMemory(memoryPatch)
    if (merged) {
      updatedMemory = merged
      memoryUpdated = true
    }
  }

  const assistantMsg = {
    id: uid(),
    role: 'assistant',
    text: cleanReply || rawReply.trim(),
    mode: effectiveMode,
    at: Date.now(),
    actions,
    memoryUpdated,
    researchSummary: {
      keywordsCount: research.keywords?.suggestions?.length || 0,
      keywordSeed: research.keywords?.seed || '',
      sites: (research.sites || []).map(s => ({ url: s.url, ok: s.ok, title: s.title || '' }))
    }
  }
  thread.messages.push(assistantMsg)
  thread.updatedAt = Date.now()

  // Move active thread to top
  store.threads = [thread, ...store.threads.filter(t => t.id !== thread.id)]
  await writeChatStore(store)

  return {
    thread,
    message: assistantMsg,
    memory: updatedMemory,
    setup: computeSetupStatus(biz30, updatedMemory)
  }
}

export async function applyBusinessChatAction(body = {}) {
  const threadId = str(body.threadId, 60)
  const messageId = str(body.messageId, 60)
  const actionId = str(body.actionId, 60)
  if (!threadId || !messageId || !actionId) throw httpError(400, 'threadId, messageId, and actionId are required')

  const store = await readChatStore()
  const thread = store.threads.find(t => t.id === threadId)
  if (!thread) throw httpError(404, 'Chat thread not found')
  const msg = thread.messages.find(m => m.id === messageId)
  if (!msg || !Array.isArray(msg.actions)) throw httpError(404, 'Message actions not found')

  const targets = actionId === 'all'
    ? msg.actions.filter(a => !a.applied)
    : msg.actions.filter(a => a.id === actionId && !a.applied)

  if (!targets.length) throw httpError(400, 'Action already applied or not found')

  let appliedCount = 0
  for (const act of targets) {
    await executeAction(act)
    act.applied = true
    act.appliedAt = Date.now()
    appliedCount++
  }

  thread.updatedAt = Date.now()
  await writeChatStore(store)

  const [biz, memory] = await Promise.all([getBusiness(30), getAiMemory()])
  return {
    ok: true,
    appliedCount,
    thread,
    memory,
    setup: computeSetupStatus(biz, memory)
  }
}
