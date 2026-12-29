import { subscribe } from '../../shell/ui/live.js'
import { noticeToast } from '../../shell/ui/notices.js'

subscribe('schedule', ({ notice }) => {
  noticeToast({ ...notice, icon: 'clock', target: { type: 'schedule', id: notice.key } }, `${notice.title}: ${notice.body}`, notice.kind)
})
