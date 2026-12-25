import { icon } from '../../shell/ui/icons.js'
import { $, esc, safeHref, api, fmt, ago, run, modal, drawer, closeLayer, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { modelSelect } from '../../ai-agents/ui/runs.js'
import { B, CH_COLORS, chIcon, money, todayStr, datalist } from './biz-shared.js'
import { renderDarazConnectCard } from './biz-daraz.js'

export const CHANNEL_GUIDES = {
  facebook: {
    portalName: 'Meta Business Suite',
    portalUrl: 'https://business.facebook.com/',
    tokenName: 'Get Meta Access Token',
    tokenUrl: 'https://developers.facebook.com/tools/explorer/',
    accountLabel: 'Facebook Page ID',
    urlPlaceholder: 'https://www.facebook.com/yourpage',
    handlePlaceholder: '@yourpage',
    apiPlaceholder: 'https://graph.facebook.com/v20.0/... (optional)',
    steps: [
      ['page', 'Open Graph API Explorer, select your Page, and generate a Page Access Token'],
      ['inbox', 'Set up Quick-Reply templates in Support for Messenger & comment inquiries'],
      ['ads', 'Track active boost/ad spend in Marketing → Ad Campaigns for ROAS'],
      ['orders', 'Log Facebook inbox orders under Sales with COD / bKash payment tracking']
    ]
  },
  daraz: {
    portalName: 'Daraz Seller Center',
    portalUrl: 'https://sellercenter.daraz.com.bd/',
    tokenName: 'Get Daraz API Key',
    tokenUrl: 'https://open.daraz.com/',
    accountLabel: 'Daraz Seller / Shop ID',
    urlPlaceholder: 'https://www.daraz.com.bd/shop/your-shop',
    handlePlaceholder: 'your-daraz-shop',
    apiPlaceholder: 'Daraz Open Platform endpoint (optional)',
    steps: [
      ['store', 'Open Daraz Open Platform to create an app and generate your API key & token'],
      ['pricing', 'Set Daraz-specific prices on your products to cover commission & packaging'],
      ['payout', 'Use payment method "Daraz Payout" on Daraz orders to track pending settlements'],
      ['rating', 'Update Seller Rating % regularly to monitor store health']
    ]
  },
  instagram: {
    portalName: 'Instagram Dashboard',
    portalUrl: 'https://www.instagram.com/',
    tokenName: 'Get Instagram API Token',
    tokenUrl: 'https://developers.facebook.com/tools/explorer/',
    accountLabel: 'IG Business Account ID',
    urlPlaceholder: 'https://www.instagram.com/yourhandle',
    handlePlaceholder: '@yourhandle',
    apiPlaceholder: 'Meta Graph IG endpoint (optional)',
    steps: [
      ['profile', 'Generate an Instagram Graph API token in Meta Graph API Explorer'],
      ['bio', 'Connect your bio link to your Own Website or WhatsApp/Messenger order flow'],
      ['reels', 'Schedule Reels & Stories in Marketing → Content Calendar'],
      ['dm', 'Log DM inquiries in Support and confirmed orders in Sales']
    ]
  },
  linkedin: {
    portalName: 'LinkedIn Page Admin',
    portalUrl: 'https://www.linkedin.com/company/setup/new/',
    tokenName: 'Get LinkedIn API Token',
    tokenUrl: 'https://www.linkedin.com/developers/apps',
    accountLabel: 'Organization / Profile ID',
    urlPlaceholder: 'https://www.linkedin.com/company/yourbusiness',
    handlePlaceholder: 'yourbusiness',
    apiPlaceholder: 'LinkedIn API / Webhook URL (optional)',
    steps: [
      ['page', 'Create an app in LinkedIn Developers and generate an OAuth access token'],
      ['content', 'Plan weekly B2B / authority posts in Marketing → Content Calendar'],
      ['leads', 'Save inbound B2B contacts into Customers with a "B2B" or "Lead" tag']
    ]
  },
  website: {
    portalName: 'Website Storefront',
    portalUrl: '',
    tokenName: 'API Keys Guide',
    tokenUrl: 'https://woocommerce.com/document/woocommerce-rest-api/',
    accountLabel: 'Domain / Store Platform',
    urlPlaceholder: 'https://yourdomain.com',
    handlePlaceholder: 'yourdomain.com',
    apiPlaceholder: 'https://yourdomain.com/wp-json/ or /api/orders',
    steps: [
      ['url', 'Enter your storefront URL and REST API endpoint (WooCommerce / Shopify / custom)'],
      ['prices', 'Configure Website pricing in Products if different from marketplaces'],
      ['renewal', 'Note domain & hosting renewal dates in channel notes'],
      ['analytics', 'Add a Monthly Website Visits KPI in Dashboard → KPIs & Targets']
    ]
  },
  youtube: {
    portalName: 'YouTube Studio',
    portalUrl: 'https://studio.youtube.com/',
    tokenName: 'Create YouTube API Key',
    tokenUrl: 'https://console.cloud.google.com/apis/credentials',
    accountLabel: 'YouTube Channel ID (UC...)',
    urlPlaceholder: 'https://www.youtube.com/@yourchannel',
    handlePlaceholder: '@yourchannel',
    apiPlaceholder: 'YouTube Data API / RSS feed URL (auto-detected)',
    steps: [
      ['channel', 'Create a YouTube Data API v3 key in Google Cloud Credentials (or use auto-RSS)'],
      ['pipeline', 'Plan video ideas, scripts, and upload dates in Marketing → Content Calendar'],
      ['kpi', 'Track Subscribers & Monthly Views targets in Dashboard → KPIs & Targets'],
      ['revenue', 'Log sponsor / affiliate / product sales attributed to YouTube']
    ]
  },
  shop: {
    portalName: 'Local Shop POS',
    portalUrl: '',
    tokenName: '',
    tokenUrl: '',
    accountLabel: 'Shop Location / Branch',
    urlPlaceholder: 'Google Maps link (optional)',
    handlePlaceholder: 'Main Branch · 10am–9pm',
    apiPlaceholder: '',
    steps: [
      ['location', 'Add shop branch name, hours, and Google Maps link'],
      ['catalog', 'Add products with Local Shop prices and low-stock thresholds'],
      ['pos', 'Use Sales → Local Shop POS for fast walk-in checkout and cash/bKash tracking'],
      ['dues', 'Track customer baki (partial payments) and shop rent/utilities in Purchases']
    ]
  }
}

export const DEFAULT_GUIDE = {
  portalName: 'Channel Dashboard',
  portalUrl: '',
  accountLabel: 'Account / Store ID',
  urlPlaceholder: 'https://...',
  handlePlaceholder: '@handle',
  apiPlaceholder: 'Optional API / Webhook URL',
  steps: [
    ['url', 'Add the channel URL and handle/account ID'],
    ['test', 'Run Verify Connection to confirm reachability'],
    ['track', 'Start logging sales, content, and support tickets for this channel']
  ]
}

function integBadge(c) {
  const st = c.integration?.status || 'not_connected'
  if (st === 'connected') return `<span class="biz-pill ok">${icon('check')}Connected</span>`
  if (st === 'configured') return `<span class="biz-pill warn">Configured</span>`
  return `<span class="biz-pill">Not connected</span>`
}

const AI_AGENTS = [['', 'Same as default'], ['claude', 'Claude Code'], ['codex', 'Codex'], ['antigravity', 'Google Antigravity']]

export function renderBusinessSettings(el) {
  const cfg = B.data.config
  const view = B.sub.setView || 'profile'
  const connCount = B.data.channels.filter(c => c.integration?.status === 'connected').length

  const profileHtml = `<div class="card">
    <h3>${icon('settings')}Business Profile & Invoicing</h3>
    <form class="biz-form" id="bizcfgform">
      <div class="biz-field"><label>Business Name</label><input name="name" value="${esc(cfg.name)}" required></div>
      <div class="biz-field"><label>Tagline</label><input name="tagline" value="${esc(cfg.tagline)}"></div>
      <div class="biz-field"><label>Phone</label><input name="phone" value="${esc(cfg.phone)}"></div>
      <div class="biz-field"><label>Email</label><input name="email" value="${esc(cfg.email)}"></div>
      <div class="biz-field full"><label>Address (shown on invoices)</label><input name="address" value="${esc(cfg.address)}"></div>
      <div class="biz-field"><label>Website</label><input name="website" value="${esc(cfg.website)}"></div>
      <div class="biz-field"><label>Default Tax %</label><input name="taxRate" type="number" step="0.1" min="0" max="100" value="${cfg.taxRate}"></div>
      <div class="biz-field"><label>Currency Code</label><input name="currency" list="dl-cur-code" value="${esc(cfg.currency)}" placeholder="BDT / USD">${datalist('dl-cur-code', ['BDT', 'USD', 'EUR', 'GBP', 'INR', 'AED', 'SAR'])}</div>
      <div class="biz-field"><label>Currency Symbol</label><input name="symbol" list="dl-cur-sym" value="${esc(cfg.symbol)}" placeholder="৳ / $">${datalist('dl-cur-sym', ['৳', '$', '€', '£', '₹', 'د.إ'])}</div>
      <div class="biz-field"><label>Invoice Prefix</label><input name="invoicePrefix" value="${esc(cfg.invoicePrefix)}"></div>
      <div class="biz-field"><label>Next Invoice #</label><input name="nextInvoice" type="number" min="1" value="${cfg.nextInvoice}"></div>
      <div class="biz-field full">
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:4px">
          <button type="submit" class="btn sm primary">${icon('save')}Save Business Profile</button>
        </div>
      </div>
    </form>
  </div>`

  const aiHtml = `<div class="card" id="biztabai">
    <h3>${icon('sparkles')}Business AI Agent</h3>
    <div class="small muted">Loading AI options…</div>
  </div>`

  const dataHtml = `<div class="col" style="gap:12px;min-width:0">
    <div class="card">
      <h3>${icon('archive')}Backup & Data Export</h3>
      <div class="small muted" style="margin:-4px 0 10px">All business data is stored locally in <span class="mono">~/.aion/business/</span>.</div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn sm primary" id="bizbkdl2">${icon('download')}Export JSON Backup</button>
        <label class="btn sm" style="cursor:pointer">${icon('upload')}Restore Backup<input type="file" id="bizbkup2" accept=".json,application/json" style="display:none"></label>
      </div>
      <div class="chips">
        <button type="button" class="chip" data-act="bizCsv" data-kind="sales">${icon('download')}Sales CSV</button>
        <button type="button" class="chip" data-act="bizCsv" data-kind="invoices">${icon('download')}Invoices CSV</button>
        <button type="button" class="chip" data-act="bizCsv" data-kind="products">${icon('download')}Products CSV</button>
        <button type="button" class="chip" data-act="bizCsv" data-kind="customers">${icon('download')}Customers CSV</button>
        <button type="button" class="chip" data-act="bizCsv" data-kind="purchases">${icon('download')}Purchases CSV</button>
      </div>
    </div>
    <div class="card">
      <h3>${icon('zap')}Bulk Import & Shortcuts</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn sm" data-act="bizImportCsv" data-kind="sales">${icon('upload')}Import Sales CSV</button>
        <button type="button" class="btn sm" data-act="bizImportCsv" data-kind="products">${icon('upload')}Import Products CSV</button>
      </div>
      <div class="chips">
        <span class="chip"><b class="mono">1–9</b> Switch docks</span>
        <span class="chip"><b class="mono">N</b> New Order</span>
        <span class="chip"><b class="mono">P</b> Local Shop POS</span>
        <span class="chip"><b class="mono">Esc</b> Close dock</span>
      </div>
    </div>
  </div>`

  el.innerHTML = `
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'profile' ? 'on' : ''}" data-act="bizSetView" data-v="profile">Profile</button>
        <button class="tab ${view === 'ai' ? 'on' : ''}" data-act="bizSetView" data-v="ai">AI Agent</button>
        <button class="tab ${view === 'channels' ? 'on' : ''}" data-act="bizSetView" data-v="channels">Channels (${connCount}/${B.data.channels.length})</button>
        <button class="tab ${view === 'data' ? 'on' : ''}" data-act="bizSetView" data-v="data">Backup</button>
      </div>
    </div>
    ${view === 'channels' ? '<div id="bizchsec"></div>' : view === 'ai' ? aiHtml : view === 'data' ? dataHtml : profileHtml}`

  if (view === 'channels') renderChannels($('#bizchsec', el))
  if (view === 'ai') paintBizTabAi($('#biztabai', el))
  if (view === 'profile') {
    $('#bizcfgform', el).onsubmit = async e => {
      e.preventDefault()
      const body = Object.fromEntries(new FormData(e.target).entries())
      await run(api('/api/business/config', { method: 'PUT', body }), 'Business settings saved')
      await B.reload()
    }
  }
  if (view === 'data') {
    $('#bizbkdl2', el).onclick = async () => {
      const data = await run(api('/api/business/backup'))
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `business-backup-${todayStr()}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast('Backup exported')
    }
    $('#bizbkup2', el).onchange = async e => {
      const f = e.target.files?.[0]
      if (!f) return
      try {
        const json = JSON.parse(await f.text())
        await run(api('/api/business/backup', { method: 'POST', body: json }), 'Backup restored')
        await B.reload()
      } catch (err) {
        toast(err.message || 'Invalid backup JSON', 'bad')
      }
    }
  }
}

on('bizSetView', el => { B.sub.setView = el.dataset.v; B.reload(true) })

async function paintBizTabAi(el) {
  const [s, o] = await Promise.all([api('/api/settings').catch(() => null), api('/api/runs/options').catch(() => null)])
  if (!el?.isConnected || !s || !o) return
  const ai = s.businessAi || { agent: '', providerId: '', model: '', effort: '' }
  const own = Boolean(ai.agent)
  const providers = own ? o.providers.filter(p => p.agent === ai.agent) : []
  const provider = providers.find(p => p.id === ai.providerId) || providers.find(p => p.builtin && !p.local) || providers[0]
  el.innerHTML = `<h3>${icon('sparkles')}Business AI Agent</h3>
    <div class="small muted" style="margin:-4px 0 12px">Choose which AI agent powers AION (setup, keyword research, competitor analysis, scope), Marketing Copywriter, and Support Reply drafts.</div>
    <div class="set-row">${icon('bot', 'muted')}<span class="set-label">Agent</span><div class="tabs">${AI_AGENTS.map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-biztab-ai="${id}">${label}</button>`).join('')}</div></div>
    ${own ? `
      <div class="set-row">${icon('plug', 'muted')}<span class="set-label">Provider</span><select id="btprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="set-row">${icon('brain', 'muted')}<span class="set-label">Model</span>${modelSelect(provider?.models || [], ai.model, 'Default', 'id="btmodel" style="width:220px"', ai.agent)}</div>
      <div class="set-row">${icon('gauge', 'muted')}<span class="set-label">Think level</span><select id="bteffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    ` : ''}
    <div class="chips" style="margin-top:12px"><span class="chip">${icon('sparkles')}AION</span><span class="chip">${icon('megaphone')}Marketing copy</span><span class="chip">${icon('headphones')}Support replies</span></div>`
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { businessAi: { ...ai, ...patch } } }), 'Business AI saved').then(() => paintBizTabAi(el)).catch(() => {})
  el.querySelectorAll('[data-biztab-ai]').forEach(btn => {
    btn.onclick = () => save({ agent: btn.dataset.biztabAi, providerId: '', model: '', effort: '' })
  })
  if (own) {
    $('#btprov', el).onchange = e => save({ providerId: e.target.value })
    $('#btmodel', el).onchange = e => save({ model: e.target.value.trim() })
    $('#bteffort', el).onchange = e => save({ effort: e.target.value })
  }
}

export function renderChannels(el) {
  const byId = new Map(B.data.summary.byChannel.map(c => [c.id, c]))
  const connected = B.data.channels.filter(c => c.integration?.status === 'connected').length

  el.innerHTML = `
    <div class="biz-bar">
      <div class="small muted">${connected}/${B.data.channels.length} channels connected · Use <b>Connect</b> on any channel for step-by-step setup.</div>
      <div class="sp"></div>
      <button class="btn primary sm" data-act="bizChEdit">${icon('plus')}Add Channel</button>
    </div>
    <div class="biz-ch-grid">${B.data.channels.map(c => {
      const st = byId.get(c.id) || { revenue: 0, profit: 0, orders: 0, openTickets: 0, adSpend: 0, posts: 0 }
      const col = CH_COLORS[c.id] || '#6b7280'
      const guide = CHANNEL_GUIDES[c.id] || DEFAULT_GUIDE
      const doneSteps = guide.steps.filter(([k]) => c.integration?.checklist?.[k]).length
      const isConn = c.integration?.status === 'connected'
      return `<div class="card biz-ch" style="--ch-c:${col};${c.active ? '' : 'opacity:.55'}">
        <div class="biz-ch-head">
          <div class="biz-ch-dot" style="background:${col}">${chIcon(c.id)}</div>
          <div class="col" style="flex:1;min-width:0">
            <b class="ellipsis">${esc(c.name)}</b>
            <span class="small muted ellipsis">${esc(c.handle || c.kind)}${c.commission ? ` · ${c.commission}% fee` : ''}</span>
          </div>
          ${isConn ? `<button class="btn sm icon" data-act="bizChSync" data-id="${c.id}" title="Sync channel status & metadata">${icon('refresh')}</button>` : ''}
          ${safeHref(c.url) ? `<a class="btn sm icon" href="${esc(safeHref(c.url))}" target="_blank" rel="noopener" title="Open ${esc(c.name)}">${icon('external')}</a>` : ''}
          ${integBadge(c)}
        </div>
        <div class="biz-ch-metrics">
          <div class="biz-mini"><div class="k">Revenue</div><div class="v">${money(st.revenue, true)}</div></div>
          <div class="biz-mini"><div class="k">Orders</div><div class="v">${st.orders}</div></div>
          <div class="biz-mini"><div class="k">Audience</div><div class="v">${fmt(c.followers)}</div></div>
          <div class="biz-mini"><div class="k ellipsis" title="${esc(c.metricLabel || 'Metric')}">${esc(c.metricLabel || 'Metric')}</div><div class="v">${fmt(c.metricValue)}</div></div>
          <div class="biz-mini"><div class="k">Posts</div><div class="v">${st.posts}</div></div>
          <div class="biz-mini"><div class="k">Tickets</div><div class="v">${st.openTickets}</div></div>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <span class="small muted">Setup ${doneSteps}/${guide.steps.length}</span>
          ${c.integration?.lastCheckMsg ? `<span class="small muted ellipsis" style="flex:1" title="${esc(c.integration.lastCheckMsg)}">· ${esc(c.integration.lastCheckMsg)}</span>` : '<span class="sp"></span>'}
        </div>
        <div class="meter" style="height:5px"><div style="width:${Math.round((doneSteps / guide.steps.length) * 100)}%;background:${col}"></div></div>
        <div class="biz-ch-actions">
          <button class="btn sm ${isConn ? '' : 'primary'}" data-act="bizChGuide" data-id="${c.id}">${icon('plug')}${isConn ? 'Manage' : 'Connect'}</button>
          <div class="sp"></div>
          <button class="btn sm" data-act="bizChFilter" data-ch="${c.id}" data-to="sales" title="Channel sales">${icon('cart')}Sales</button>
          <button class="btn sm" data-act="bizChFilter" data-ch="${c.id}" data-to="marketing" title="Channel marketing">${icon('megaphone')}Mkt</button>
          <button class="btn sm" data-act="bizChFilter" data-ch="${c.id}" data-to="support" title="Channel support">${icon('headphones')}Sup</button>
        </div>
      </div>`
    }).join('')}
      <button type="button" class="card biz-ch-add" data-act="bizChEdit">
        ${icon('plus')}
        <b>Add Custom Channel</b>
        <span class="small muted">WhatsApp, TikTok, Amazon, Shopify, etc.</span>
      </button>
    </div>`
}

on('bizChGuide', el => {
  const c = B.data.channels.find(x => x.id === el.dataset.id)
  if (!c) return
  const guide = CHANNEL_GUIDES[c.id] || DEFAULT_GUIDE
  const integ = c.integration || {}
  const checklist = { ...(integ.checklist || {}) }

  const d = drawer(`Connect ${c.name}`, `
    <div class="biz-wizard">
      ${c.id === 'daraz' ? `<div class="biz-wiz-step" id="bizdrzcard" style="border-color:color-mix(in srgb, #f85606 55%, var(--line))"></div>` : ''}
      <div class="biz-wiz-step" style="border-color:color-mix(in srgb, var(--accent) 45%, var(--line))">
        <div class="biz-wiz-head">
          <span class="biz-wiz-num">${icon('zap')}</span>
          <div class="col" style="flex:1;min-width:0">
            <b>Automated Connect (${esc(c.name)})</b>
            <span class="small muted">Generate an API key/token on ${esc(c.name)}, paste your URL/handle + token below, and connect live.</span>
          </div>
          ${guide.tokenUrl ? `<a class="btn sm" href="${esc(guide.tokenUrl)}" target="_blank" rel="noopener">${icon('external')}${esc(guide.tokenName || 'Generate API Token')}</a>` : ''}
        </div>
        <div class="biz-form" style="margin-top:10px">
          <div class="biz-field ${guide.tokenUrl ? '' : 'full'}"><label>${c.id === 'shop' ? 'Branch Name / Maps URL' : 'URL or @handle'}</label><input id="bizautoinput" value="${esc(c.url || c.handle || '')}" placeholder="${esc(guide.urlPlaceholder || guide.handlePlaceholder)}"></div>
          ${guide.tokenUrl ? `<div class="biz-field"><label>API Key / Access Token${integ.hasSecret ? ' (saved)' : ''}</label><input id="bizautokey" type="password" autocomplete="off" placeholder="${integ.hasSecret ? '•••••••• (saved)' : 'Paste generated key / token'}"></div>` : ''}
        </div>
        <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
          <button type="button" class="btn sm primary" id="bizautogo">${icon('zap')}Auto-Connect & Verify API</button>
          <span class="small muted" id="bizautores" style="flex:1;min-width:160px">${integ.lastCheckMsg ? `${esc(integ.lastCheckMsg)}${integ.lastCheckedAt ? ` · ${ago(integ.lastCheckedAt)}` : ''}` : ''}</span>
        </div>
      </div>

      <div class="biz-wiz-step">
        <div class="biz-wiz-head">
          <span class="biz-wiz-num">1</span>
          <div class="col" style="flex:1;min-width:0">
            <b>Guided Setup Checklist</b>
            <span class="small muted">Tick off each step as you finish setting up ${esc(c.name)}.</span>
          </div>
          ${guide.portalUrl ? `<a class="btn sm" href="${esc(guide.portalUrl)}" target="_blank" rel="noopener">${icon('external')}${esc(guide.portalName)}</a>` : ''}
        </div>
        <div class="biz-wiz-list" id="bizwizchk" style="margin-top:8px">
          ${guide.steps.map(([k, text]) => `<label class="biz-wiz-chk">
            <input type="checkbox" data-step="${esc(k)}" ${checklist[k] ? 'checked' : ''}>
            <span>${esc(text)}</span>
          </label>`).join('')}
        </div>
      </div>

      <div class="biz-wiz-step">
        <details>
          <summary class="biz-wiz-head">
            <span class="biz-wiz-num">2</span>
            <div class="col" style="flex:1;min-width:0">
              <b>Advanced Settings & API Credentials</b>
              <span class="small muted">URL, handle, commission %, API/webhook URL, token, metrics & notes.</span>
            </div>
            <span class="btn sm">${icon('sliders')}Edit Details</span>
          </summary>
          <form class="biz-form" id="bizwizf" style="margin-top:10px">
            <div class="biz-field full"><label>${c.id === 'shop' ? 'Google Maps / Shop URL (optional)' : 'Page / Store / Channel URL'}</label><input name="url" value="${esc(c.url || '')}" placeholder="${esc(guide.urlPlaceholder)}"></div>
            <div class="biz-field"><label>Handle / Label</label><input name="handle" value="${esc(c.handle || '')}" placeholder="${esc(guide.handlePlaceholder)}"></div>
            <div class="biz-field"><label>${esc(guide.accountLabel)}</label><input name="accountId" value="${esc(integ.accountId || '')}"></div>
            <div class="biz-field"><label>Connection Mode</label><select name="mode">
              <option value="manual" ${(integ.mode || 'manual') === 'manual' ? 'selected' : ''}>Manual / Guided Tracking</option>
              <option value="api" ${integ.mode === 'api' ? 'selected' : ''}>API Endpoint</option>
              <option value="webhook" ${integ.mode === 'webhook' ? 'selected' : ''}>Webhook</option>
            </select></div>
            <div class="biz-field"><label>Commission / Fee %</label><input name="commission" type="number" step="0.1" min="0" max="100" value="${c.commission ?? 0}"></div>
            ${guide.apiPlaceholder ? `
              <div class="biz-field full"><label>API / Webhook URL (optional)</label><input name="apiEndpoint" value="${esc(integ.apiEndpoint || '')}" placeholder="${esc(guide.apiPlaceholder)}"></div>
              <div class="biz-field full"><label>API Token / Secret (optional · stored locally${integ.hasSecret ? ' · saved' : ''})</label><input name="apiKey" type="password" autocomplete="off" placeholder="${integ.hasSecret ? '•••••••• (leave blank to keep saved)' : 'Paste token if using API/webhook'}"></div>
            ` : ''}
            <div class="biz-field"><label>Followers / Subscribers</label><input name="followers" type="number" min="0" value="${c.followers ?? 0}"></div>
            <div class="biz-field"><label>${esc(c.metricLabel || 'Key Metric')}</label><input name="metricValue" type="number" value="${c.metricValue ?? 0}"></div>
            <div class="biz-field full"><label>Notes (renewal dates, SOP, reminders)</label><textarea name="notes">${esc(c.notes || '')}</textarea></div>
          </form>
        </details>
      </div>

      <div class="biz-wiz-step">
        <div class="biz-wiz-head">
          <span class="biz-wiz-num">3</span>
          <div class="col" style="flex:1;min-width:0">
            <b>Verify & Save</b>
            <span class="small muted" id="bizwizres">${integ.lastCheckMsg ? `${esc(integ.lastCheckMsg)}${integ.lastCheckedAt ? ` · ${ago(integ.lastCheckedAt)}` : ''}` : 'Save checklist/details and run a quick connection check.'}</span>
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <button type="button" class="btn sm" id="bizwizsave">${icon('save')}Save</button>
            <button type="button" class="btn sm primary" id="bizwizverify">${icon('check')}Save & Verify</button>
          </div>
        </div>
      </div>
    </div>`, { sub: `${esc(c.name)} · Guided Integration` })

  const collectBody = () => {
    const fd = Object.fromEntries(new FormData($('#bizwizf', d)).entries())
    const checks = {}
    d.querySelectorAll('#bizwizchk input[type="checkbox"]').forEach(cb => { checks[cb.dataset.step] = cb.checked })
    return {
      id: c.id,
      name: c.name,
      url: fd.url,
      handle: fd.handle,
      commission: fd.commission,
      followers: fd.followers,
      metricValue: fd.metricValue,
      notes: fd.notes,
      integration: {
        mode: fd.mode,
        accountId: fd.accountId,
        apiEndpoint: fd.apiEndpoint || '',
        apiKey: fd.apiKey || '',
        checklist: checks
      }
    }
  }

  if (c.id === 'daraz') renderDarazConnectCard($('#bizdrzcard', d))

  $('#bizautogo', d).onclick = async () => {
    const btn = $('#bizautogo', d)
    const out = $('#bizautores', d)
    const input = $('#bizautoinput', d).value.trim()
    const apiKey = $('#bizautokey', d)?.value?.trim() || $('#bizwizf input[name="apiKey"]', d)?.value?.trim() || ''
    btn.disabled = true
    out.textContent = `Auto-connecting ${c.name}…`
    out.style.color = ''
    try {
      const updated = await run(api(`/api/business/channels/${c.id}/autoconnect`, { method: 'POST', body: { input, apiKey } }), `${c.name} auto-connected`)
      const f = $('#bizwizf', d)
      if (f) {
        if (updated.url) f.url.value = updated.url
        if (updated.handle) f.handle.value = updated.handle
        if (updated.integration?.accountId) f.accountId.value = updated.integration.accountId
        if (updated.integration?.apiEndpoint && f.apiEndpoint) f.apiEndpoint.value = updated.integration.apiEndpoint
        if (updated.integration?.mode) f.mode.value = updated.integration.mode
        if (updated.commission != null) f.commission.value = updated.commission
        if (updated.followers != null) f.followers.value = updated.followers
        if (updated.metricValue != null) f.metricValue.value = updated.metricValue
      }
      d.querySelectorAll('#bizwizchk input[type="checkbox"]').forEach(cb => {
        if (updated.integration?.checklist?.[cb.dataset.step]) cb.checked = true
      })
      out.textContent = updated.integration?.lastCheckMsg || 'Connected'
      out.style.color = updated.integration?.lastCheckOk ? 'var(--good)' : 'var(--warn)'
      $('#bizwizres', d).textContent = out.textContent
      await B.reload()
    } catch (e) {
      out.textContent = e.message
      out.style.color = 'var(--bad)'
    } finally {
      btn.disabled = false
    }
  }

  $('#bizwizsave', d).onclick = async () => {
    await run(api('/api/business/channels', { method: 'POST', body: collectBody() }), 'Channel saved')
    await B.reload()
  }

  $('#bizwizverify', d).onclick = async () => {
    const btn = $('#bizwizverify', d)
    const resEl = $('#bizwizres', d)
    btn.disabled = true
    resEl.textContent = 'Saving and checking connection…'
    try {
      await api('/api/business/channels', { method: 'POST', body: collectBody() })
      const verified = await run(api(`/api/business/channels/${c.id}/verify`, { method: 'POST' }))
      resEl.textContent = verified.integration?.lastCheckMsg || 'Checked'
      resEl.style.color = verified.integration?.lastCheckOk ? 'var(--good)' : 'var(--warn)'
      await B.reload()
    } catch (e) {
      resEl.textContent = e.message
      resEl.style.color = 'var(--bad)'
    } finally {
      btn.disabled = false
    }
  }
})

on('bizChSync', async el => {
  el.disabled = true
  try {
    if (el.dataset.id === 'daraz') {
      const st = await api('/api/business/daraz/status').catch(() => null)
      if (st?.connected) {
        await run(api('/api/business/daraz/sync', { method: 'POST', body: { days: B.days === 'all' ? 90 : B.days } }), 'Daraz store synced')
        await B.reload()
        return
      }
    }
    const updated = await run(api(`/api/business/channels/${el.dataset.id}/autoconnect`, { method: 'POST', body: {} }), 'Channel synced')
    if (updated) await B.reload()
  } finally {
    el.disabled = false
  }
})

on('bizChEdit', el => {
  const c = el.dataset.id ? B.data.channels.find(x => x.id === el.dataset.id) : null
  const m = modal(c ? `Edit ${c.name}` : 'Add Channel', `
    <form class="biz-form" id="bizchf">
      <div class="biz-field"><label>Channel Name</label><input name="name" value="${esc(c?.name || '')}" required></div>
      <div class="biz-field"><label>Handle / Store ID</label><input name="handle" value="${esc(c?.handle || '')}" placeholder="@page / store-id"></div>
      <div class="biz-field full"><label>Dashboard / Page URL</label><input name="url" value="${esc(c?.url || '')}" placeholder="https://..."></div>
      <div class="biz-field"><label>Commission / Fee %</label><input name="commission" type="number" step="0.1" min="0" max="100" value="${c?.commission ?? 0}"></div>
      <div class="biz-field"><label>Followers / Subscribers</label><input name="followers" type="number" min="0" value="${c?.followers ?? 0}"></div>
      <div class="biz-field"><label>Key Metric Label</label><input name="metricLabel" value="${esc(c?.metricLabel || 'Monthly Reach')}"></div>
      <div class="biz-field"><label>Key Metric Value</label><input name="metricValue" type="number" value="${c?.metricValue ?? 0}"></div>
      <div class="biz-field full"><label>Notes (renewal dates, login email, rules)</label><textarea name="notes">${esc(c?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizchsave">${icon('save')}Save Channel</button>`)
  $('#bizchsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizchf', m)).entries())
    if (c) body.id = c.id
    await run(api('/api/business/channels', { method: 'POST', body }), 'Channel saved')
    closeLayer()
    await B.reload()
  }
})
