const FREE_ACTS = new Set(`agentTab aiChat allAgents appCenter askLines backupTab bizChFilter bizCustTab bizCustView bizDashView bizDrzDockTab bizDrzProdFilter bizFbDockTab bizFit bizGoPos bizInvView bizMktView bizNodeOpen bizPipeGo bizProdView bizPurView bizRange bizSalesMode bizSetView bizSupView bizZoom bkPage bkView
  chatHeadOpen close copyText designLayout designPane dockBack dockMin dockWinMenu fuFilter fullscreen histAgent histSort histTab homeClose homeFit homeZoom mdDesc mdFilter mdGo mdPage mdPv mdPvClose mdReload mdSize mdZoom msgCopy noteClose noticeOpen noticeRead noticeReadAll notices open openMem pickAccent pickTheme plugCat popOpen
  ppBackToFile ppCopyPath ppDiffView ppDir ppDocFollow ppFile ppFileClose ppFollow ppGitDiff ppGitDiffClose ppMore ppShowLog ppTab ppTreeDir ppTreeRefresh prefPreview prefTest prefToggle project quotaRefresh range refresh regMore resetAccent runLog runOpen session settings showList showOpen showReload sketchClose sketchOpen skillFilter skillOpen noteOpen
  tbArrange tbFocus tbFocusPop tbMenu tbShowCanvas tbSnapActive termClose termPick termToggle toggleSide trackTab usageView ytOpen`.split(/\s+/))
const ALWAYS_ACT = /(del|delete|remove|purge|uninstall|install|clear|reset|discard|restore|undo|commit|merge|push|gitai|branch|stop|kill|restart|cancel|deact|approve|install|phone|studio|start|run|send|reply|publish|post|rts|pack|sync|priceqty|connect|providers)/i
const ALWAYS_WORD = /\b(delete|remove|erase|discard|uninstall|install|reset|restart|stop|kill|terminate|push|commit|merge|publish|upload|send|reply|pay|order|buy|approve|allow|permission|bypass|full access|restore|flash|run|start|pair|connect|log ?out|sign ?out|turn on|turn off|clean)\b/i
const WRITES = new Set(['text', 'textarea', 'search'])

export function riskOf({ tag, act = '', label = '', href = '', classes = '', kind = '', isConfirm = false }) {
  if (isConfirm || /\bdanger\b/.test(classes)) return 'always'
  if (tag === 'textarea' || (tag === 'input' && WRITES.has(kind))) return 'free'
  if (FREE_ACTS.has(act)) return 'free'
  if ((act && ALWAYS_ACT.test(act)) || ALWAYS_WORD.test(label)) return 'always'
  if (tag === 'a' && href.startsWith('#/')) return 'free'
  return 'ask'
}
