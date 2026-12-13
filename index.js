/**
 * Host half of the update guard.
 *
 * Registers one authenticated exact Fetch route on the browser transport. The
 * page asks it which installed plugins declare support for the release the
 * Desktop shell is about to download; nothing is cached and no plugin is
 * activated or modified.
 *
 * The route is registered through `ctx.inject(['connection'], …)` rather than a
 * one-shot `ctx.get('connection')`: reading the service in `apply` only sees it
 * when the connection plugin happens to have started first, and a Host that
 * composes this row earlier would otherwise stay active with no route, leaving
 * every check reporting that the endpoint is unavailable.
 */

import { HINTS_PATH, REPORT_PATH, buildHints, buildReport, readInventory } from './compat.js'

/**
 * Answer with a body and no-store caching.
 * @param {unknown} body - JSON-serializable payload
 * @param {number} status - HTTP status
 * @returns {Response} the response
 */
function json(body, status) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * Read the compatibility report for the requested target version.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning Host context
 * @param {Request} request - incoming GET request
 * @returns {Promise<Response>} the report or a failure the page reports
 */
async function respond(ctx, request) {
  const target = new URL(request.url).searchParams.get('version')
  if (typeof target !== 'string' || target.trim() === '') {
    return json({ error: 'missing-version' }, 400)
  }
  try {
    const manager = ctx.get('pluginManager')
    const inventory = manager === undefined ? undefined : await readInventory(manager)
    const report = await buildReport({ targetVersion: target.trim(), inventory })
    return json(report, 200)
  } catch (error) {
    return json({ error: 'report-failed', message: error instanceof Error ? error.message : String(error) }, 500)
  }
}

/**
 * Read the "installable once DSH is updated" hint for one plugin. The page asks
 * per plugin, so one slow registry answer never holds the other rows back.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning Host context
 * @param {Request} request - incoming GET request
 * @returns {Promise<Response>} hints by package name, or why none were read
 */
async function respondHints(ctx, request) {
  const url = new URL(request.url)
  const target = url.searchParams.get('version')
  if (typeof target !== 'string' || target.trim() === '') {
    return json({ error: 'missing-version' }, 400)
  }
  const single = url.searchParams.get('name')
  const names = typeof single === 'string' && single.trim() !== ''
    ? [single.trim()]
    : (url.searchParams.get('names') ?? '').split(',').map((name) => name.trim()).filter((name) => name !== '')
  try {
    const hints = await buildHints({ manager: ctx.get('pluginManager'), targetVersion: target.trim(), names })
    return json({ hints }, 200)
  } catch (error) {
    return json({ error: 'hints-failed', message: error instanceof Error ? error.message : String(error) }, 500)
  }
}

/**
 * Register the report route for as long as this bundle is mounted, waiting for
 * the connection service instead of assuming it is already mounted.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning Host context
 */
export function apply(ctx) {
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = connectionCtx.get('connection')
    if (connection === undefined || connection.fetch === undefined) return
    connectionCtx.effect(() => connection.fetch.register({
      path: REPORT_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: (request) => respond(ctx, request),
    }), 'update-guard: plugin compatibility route')
    connectionCtx.effect(() => connection.fetch.register({
      path: HINTS_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: (request) => respondHints(ctx, request),
    }), 'update-guard: upgrade hints route')
  })
}
