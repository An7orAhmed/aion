import { secretFor } from '../../vault/server/index.js'
import { createApi } from './api.js'

export const tools = createApi({ secretFor })
