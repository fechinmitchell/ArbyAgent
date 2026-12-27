import { del, get, list, put } from '@vercel/blob'

const access = 'private'

export const store = {
  save: (path, body) => put(path, body, { access, contentType: 'application/json' }),

  replace: (path, body) => put(path, body, { access, contentType: 'application/json', allowOverwrite: true }),
  remove: (path) => del(path),

  async read(path) {
    const file = await get(path, { access, useCache: false })
    return file?.statusCode === 200 ? new Response(file.stream).text() : null
  },

  async list(prefix) {
    const paths = []
    let cursor
    do {
      const page = await list({ prefix, cursor, limit: 1000 })
      paths.push(...page.blobs.map((blob) => blob.pathname))
      cursor = page.hasMore ? page.cursor : undefined
    } while (cursor)
    return paths
  },
}
