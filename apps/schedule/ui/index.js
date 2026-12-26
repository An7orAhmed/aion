import { toast } from '../../shell/ui/core.js'
import { subscribe } from '../../shell/ui/live.js'
import { addNotice } from '../../shell/ui/notices.js'

subscribe('schedule', ({ notice }) => {
  addNotice({ ...notice, icon: 'clock', target: { type: 'schedule', id: notice.key } })
  toast(`${notice.title}: ${notice.body}`, notice.kind)
})
