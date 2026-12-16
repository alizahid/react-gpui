import { httpRouter } from 'convex/server'
import { split, write } from './stories'

const http = httpRouter()

http.route({ path: '/story', method: 'POST', handler: write })
http.route({ path: '/split', method: 'GET', handler: split })

export default http
