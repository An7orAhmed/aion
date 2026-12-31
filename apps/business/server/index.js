import * as biz from './business.js'
import * as bizAi from './business-ai.js'
import * as daraz from './daraz.js'

export function routes(route) {
  route('GET', '/api/business/badge', () => biz.badge())
  route('GET', '/api/business', ({ query }) => biz.getBusiness(query.get('days') || 30))
  route('PUT', '/api/business/config', ({ body }) => biz.saveConfig(body))
  route('POST', '/api/business/channels', ({ body }) => biz.saveChannel(body))
  route('POST', '/api/business/channels/:id/verify', ({ params }) => biz.verifyChannel(params.id))
  route('POST', '/api/business/channels/:id/autoconnect', ({ params, body }) => biz.autoConnectChannel(params.id, body))
  route('POST', '/api/business/products', ({ body }) => biz.saveProduct(body))
  route('POST', '/api/business/products/:id/stock', ({ params, body }) => biz.adjustStock(params.id, body.delta))
  route('DELETE', '/api/business/products/:id', ({ params }) => biz.deleteProduct(params.id))
  route('POST', '/api/business/customers', ({ body }) => biz.saveCustomer(body))
  route('DELETE', '/api/business/customers/:id', ({ params }) => biz.deleteCustomer(params.id))
  route('POST', '/api/business/sales', ({ body }) => biz.saveSale(body))
  route('DELETE', '/api/business/sales/:id', ({ params }) => biz.deleteSale(params.id))
  route('POST', '/api/business/invoices', ({ body }) => biz.saveInvoice(body))
  route('POST', '/api/business/invoices/from-sale', ({ body }) => biz.invoiceFromSale(body.saleId))
  route('DELETE', '/api/business/invoices/:id', ({ params }) => biz.deleteInvoice(params.id))
  route('POST', '/api/business/purchases', ({ body }) => biz.savePurchase(body))
  route('DELETE', '/api/business/purchases/:id', ({ params }) => biz.deletePurchase(params.id))
  route('POST', '/api/business/suppliers', ({ body }) => biz.saveSupplier(body))
  route('DELETE', '/api/business/suppliers/:id', ({ params }) => biz.deleteSupplier(params.id))
  route('POST', '/api/business/marketing/posts', ({ body }) => biz.savePost(body))
  route('DELETE', '/api/business/marketing/posts/:id', ({ params }) => biz.deletePost(params.id))
  route('POST', '/api/business/marketing/campaigns', ({ body }) => biz.saveCampaign(body))
  route('DELETE', '/api/business/marketing/campaigns/:id', ({ params }) => biz.deleteCampaign(params.id))
  route('GET', '/api/business/social/facebook', () => biz.getFacebookFeed())
  route('POST', '/api/business/social/facebook/comment', ({ body }) => biz.replyFacebookComment(body))
  route('POST', '/api/business/social/facebook/message', ({ body }) => biz.sendFacebookMessage(body))
  route('POST', '/api/business/social/publish', ({ body }) => biz.publishMultiSocial(body))
  route('POST', '/api/business/support/tickets', ({ body }) => biz.saveTicket(body))
  route('DELETE', '/api/business/support/tickets/:id', ({ params }) => biz.deleteTicket(params.id))
  route('POST', '/api/business/support/templates', ({ body }) => biz.saveTemplate(body))
  route('DELETE', '/api/business/support/templates/:id', ({ params }) => biz.deleteTemplate(params.id))
  route('POST', '/api/business/kpis', ({ body }) => biz.saveKpi(body))
  route('DELETE', '/api/business/kpis/:id', ({ params }) => biz.deleteKpi(params.id))
  route('POST', '/api/business/tasks', ({ body }) => biz.saveTask(body))
  route('DELETE', '/api/business/tasks/:id', ({ params }) => biz.deleteTask(params.id))
  route('GET', '/api/business/export', async ({ query }) => ({ __raw: await biz.exportCsv(query.get('kind') || 'sales') }))
  route('POST', '/api/business/import-csv', ({ body }) => biz.importCsv(body.kind, body.csv, body.channel))
  route('GET', '/api/business/backup', () => biz.exportBackup())
  route('POST', '/api/business/backup', ({ body }) => biz.importBackup(body))
  route('POST', '/api/business/ai', ({ body }) => biz.aiBusiness(body.kind, body.payload || {}))
  route('GET', '/api/business/chat', () => bizAi.getBusinessChatState())
  route('POST', '/api/business/chat/threads', ({ body }) => bizAi.createChatThread(body))
  route('DELETE', '/api/business/chat/threads/:id', ({ params }) => bizAi.deleteChatThread(params.id))
  route('POST', '/api/business/chat/send', ({ body }) => bizAi.sendBusinessChat(body))
  route('POST', '/api/business/chat/apply', ({ body }) => bizAi.applyBusinessChatAction(body))
  route('PUT', '/api/business/chat/memory', ({ body }) => bizAi.saveAiMemory(body))
  route('GET', '/api/business/daraz/status', ({ req }) => daraz.getDarazStatus(req.headers.host || ''))
  route('POST', '/api/business/daraz/config', ({ body }) => daraz.saveDarazConfig(body))
  route('POST', '/api/business/daraz/exchange', ({ body }) => daraz.exchangeDarazCode(body.code))
  route('GET', '/api/business/daraz/callback', async ({ query }) => {
    const code = query.get('code') || ''
    try {
      const out = await daraz.finishDarazAuthorize(code)
      return { __raw: { data: daraz.renderOAuthCallbackHtml({ ok: true, message: out.verifyMsg || 'Daraz store authorized and connected.' }), type: 'text/html; charset=utf-8' } }
    } catch (e) {
      return { __raw: { data: daraz.renderOAuthCallbackHtml({ ok: false, message: e.message || 'Authorization failed' }), type: 'text/html; charset=utf-8' } }
    }
  }, { landing: true })
  route('POST', '/api/business/daraz/authorize', () => daraz.startDarazAuthorize())
  route('POST', '/api/business/daraz/refresh', () => daraz.refreshDarazToken())
  route('POST', '/api/business/daraz/disconnect', () => daraz.disconnectDaraz())
  route('POST', '/api/business/daraz/sync', ({ body }) => daraz.syncDarazStore(body || {}))
  route('GET', '/api/business/daraz/products', ({ query }) => daraz.getDarazProducts({
    filter: query.get('filter') || 'all',
    limit: query.get('limit') || 50,
    offset: query.get('offset') || 0,
    search: query.get('search') || ''
  }))
  route('GET', '/api/business/daraz/orders', ({ query }) => daraz.getDarazOrders({
    days: query.get('days') || 30,
    status: query.get('status') || '',
    limit: query.get('limit') || 50,
    offset: query.get('offset') || 0
  }))
  route('GET', '/api/business/daraz/finance', ({ query }) => daraz.getDarazFinance({ days: query.get('days') || 30 }))
  route('GET', '/api/business/daraz/categories', ({ query }) => daraz.getDarazCategories(query.get('q') || ''))
  route('GET', '/api/business/daraz/category-attrs', ({ query }) => daraz.getDarazCategoryAttributes(query.get('id') || ''))
  route('GET', '/api/business/daraz/brands', ({ query }) => daraz.getDarazBrands({ search: query.get('q') || '', startRow: query.get('startRow') || 0, pageSize: query.get('pageSize') || 50 }))
  route('POST', '/api/business/daraz/image/migrate', ({ body }) => daraz.migrateDarazImage(body.url))
  route('POST', '/api/business/daraz/products/price-qty', ({ body }) => daraz.updateDarazPriceQuantity(body))
  route('POST', '/api/business/daraz/products/create', ({ body }) => daraz.createDarazProduct(body))
  route('POST', '/api/business/daraz/products/update', ({ body }) => daraz.updateDarazProduct(body))
  route('POST', '/api/business/daraz/products/deactivate', ({ body }) => daraz.deactivateDarazProduct(body))
  route('POST', '/api/business/daraz/orders/providers', ({ body }) => daraz.getDarazShipmentProviders(body))
  route('POST', '/api/business/daraz/orders/pack', ({ body }) => daraz.packDarazOrder(body))
  route('POST', '/api/business/daraz/orders/document', ({ body }) => daraz.getDarazPackageDocument(body))
  route('POST', '/api/business/daraz/orders/rts', ({ body }) => daraz.readyToShipDarazPackage(body))
  route('POST', '/api/business/daraz/orders/cancel/validate', ({ body }) => daraz.validateDarazCancel(body))
  route('POST', '/api/business/daraz/orders/cancel', ({ body }) => daraz.cancelDarazOrder(body))
  route('GET', '/api/business/daraz/im/sessions', ({ query }) => daraz.getDarazImSessions({ days: query.get('days') || 30, pageSize: query.get('pageSize') || 20, lastSessionId: query.get('lastSessionId') || '' }))
  route('GET', '/api/business/daraz/im/messages', ({ query }) => daraz.getDarazImMessages({ sessionId: query.get('sessionId') || '', days: query.get('days') || 30, pageSize: query.get('pageSize') || 20 }))
  route('POST', '/api/business/daraz/im/send', ({ body }) => daraz.sendDarazImMessage(body))
  route('POST', '/api/business/daraz/im/read', ({ body }) => daraz.markDarazImRead(body))
  route('GET', '/api/business/daraz/reviews', ({ query }) => daraz.getDarazReviews({ itemId: query.get('itemId') || '', days: query.get('days') || 90, page: query.get('page') || 1 }))
  route('POST', '/api/business/daraz/reviews/reply', ({ body }) => daraz.replyDarazReview(body))
  route('GET', '/api/business/daraz/promotions', ({ query }) => daraz.getDarazPromotions({ status: query.get('status') || '' }))
  route('POST', '/api/business/daraz/promotions/voucher', ({ body }) => daraz.createDarazVoucher(body))
  route('POST', '/api/business/daraz/promotions/toggle', ({ body }) => daraz.toggleDarazPromotion(body))
}
