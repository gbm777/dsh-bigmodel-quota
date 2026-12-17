/**
 * bigmodel-quota — DeepSeek Harness host plugin.
 *
 * Reads the BigModel / 智谱 GLM Coding Plan API key from DSH's credential
 * store (never from plugin config or a second file), calls the official
 * quota-limit endpoint with the raw key as the Authorization value, and
 * serves a normalized snapshot over a loopback Connection RPC channel for
 * the conversation composer quota pill.
 *
 * No dsh core changes, zero runtime npm dependencies beyond the credential
 * package that the host already provides. Values are TTL-cached in memory;
 * the key itself never leaves the credentials service.
 *
 * @module bigmodel-quota
 */

export const name = 'bigmodel-quota'
export const inject = []

const RPC_CHANNEL = '/bigmodel-quota'
// credentialRef() is a compile-time-only brand (brandString is a runtime
// no-op); the credentials service accepts the plain identifier. Keeping it
// as a literal avoids a runtime import of a Host-internal package that an
// installed plugin cannot resolve from its own directory.
const KEY_REF = 'ZAI_CODING_CN_API_KEY'
const QUOTA_ENDPOINT = 'https://bigmodel.cn/api/monitor/usage/quota/limit'
const DEFAULT_TTL = 60_000

/** In-memory cache: last good snapshot + timestamp. */
let cache = { at: 0, payload: undefined }

const gConsole = globalThis.console

function getLogger(ctx) {
  if (typeof ctx.logger === 'function') return ctx.logger(name)
  if (ctx.logger && typeof ctx.logger === 'object') return ctx.logger
  return gConsole
}

/**
 * Resolve the stored API key. Consumers resolve per operation so a key added
 * or rotated in settings takes effect without a restart.
 */
async function resolveKey(getService) {
  let credentials
  try {
    credentials = getService('credentials')
  } catch {
    credentials = undefined
  }
  if (credentials == null || typeof credentials.resolve !== 'function') {
    return { ok: false, reason: 'credentials-service-unavailable' }
  }
  try {
    const hit = await credentials.resolve(KEY_REF)
    if (hit == null || typeof hit.value !== 'string' || hit.value.length === 0) {
      return { ok: false, reason: 'credential-missing' }
    }
    return { ok: true, value: hit.value }
  } catch (error) {
    return { ok: false, reason: `credential-error: ${String(error).slice(0, 120)}` }
  }
}

/** Normalize one upstream limit row into a stable view-model. */
function normalizeLimit(row) {
  if (row == null || typeof row !== 'object') return null
  return {
    unit: row.unit,
    number: row.number,
    usage: row.usage,
    currentValue: row.currentValue,
    remaining: row.remaining,
    percentage: row.percentage,
    nextResetTime: row.nextResetTime,
  }
}

/**
 * Fetch + normalize the quota snapshot from BigModel. The API expects the
 * raw key in the Authorization header (no "Bearer " prefix).
 */
async function fetchQuota(key, config, log) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const endpoint = config.endpoint ?? QUOTA_ENDPOINT
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: key },
      signal: controller.signal,
    })
    const text = await response.text()
    if (!response.ok) {
      return { ok: false, status: response.status, detail: text.slice(0, 300) }
    }
    let body
    try {
      body = JSON.parse(text)
    } catch {
      return { ok: false, status: response.status, detail: 'invalid JSON from upstream' }
    }
    if (body == null || typeof body !== 'object' || body.code !== 200) {
      return {
        ok: false,
        status: 200,
        detail: typeof body?.msg === 'string' ? body.msg : `upstream code ${body?.code}`,
      }
    }
    const data = body.data ?? {}
    const limits = Array.isArray(data.limits)
      ? data.limits.map(normalizeLimit).filter((row) => row != null)
      : []
    return {
      ok: true,
      payload: {
        generatedAt: Date.now(),
        level: data.level,
        limits,
      },
    }
  } catch (error) {
    const aborted = error?.name === 'AbortError'
    return { ok: false, detail: aborted ? 'upstream timeout' : String(error).slice(0, 300) }
  } finally {
    clearTimeout(timeout)
  }
}

/** Build the RPC handler. Every failure becomes an {ok:false} envelope. */
function createRpcHandler(getService, config, log) {
  const ttl = Number.isFinite(config.cacheTtlMs) ? config.cacheTtlMs : DEFAULT_TTL
  return async (endpoint) => {
    try {
      if (endpoint !== 'quota.get') {
        return { ok: false, error: { code: 'unknown-endpoint', message: `no such endpoint: ${endpoint}` } }
      }

      const keyResult = await resolveKey(getService)
      if (!keyResult.ok) {
        return {
          ok: false,
          error: { code: keyResult.reason, message: keyResult.reason === 'credential-missing'
            ? '未配置 ZAI_CODING_CN_API_KEY 凭据' : keyResult.reason },
        }
      }

      // Serve a fresh-enough cache without hitting upstream again.
      if (cache.payload != null && Date.now() - cache.at < ttl) {
        return { ok: true, value: { ...cache.payload, cached: true } }
      }

      const result = await fetchQuota(keyResult.value, config, log)
      if (!result.ok) {
        return { ok: false, error: { code: 'upstream-error', message: result.detail, status: result.status } }
      }
      cache = { at: Date.now(), payload: result.payload }
      return { ok: true, value: { ...result.payload, cached: false } }
    } catch (error) {
      log.error?.('bigmodel-quota: rpc failed:', String(error))
      return { ok: false, error: { code: 'internal', message: String(error).slice(0, 300) } }
    }
  }
}

/**
 * Wire format (must stay byte-compatible with dsh-client-connection):
 * request  = { type: 'client-request', rpcId: string, method: endpoint, payload }
 * response = { type: 'server-response', rpcId, result: { ok: true, value }
 *            | { ok: false, error: { code, message, details } } }
 */
function fullResponse(rpcId, result) {
  return { type: 'server-response', rpcId, result }
}

function errorResult(code, message, details) {
  return { ok: false, error: { code, message, details: details ?? {} } }
}

/**
 * Buffer one request body and parse it as the client-request envelope.
 * Returns { ok, rpcId?, method?, payload? } or an error description.
 */
async function readEnvelope(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 1_048_576) return { ok: false, status: 413, detail: 'request body too large' }
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return { ok: false, status: 400, detail: 'body is not JSON' }
  }
  if (body == null || typeof body !== 'object' || body.type !== 'client-request'
    || typeof body.rpcId !== 'string' || body.rpcId.length === 0
    || typeof body.method !== 'string') {
    return { ok: false, status: 400, detail: 'invalid envelope' }
  }
  return { ok: true, rpcId: body.rpcId, method: body.method, payload: body.payload }
}

/** Write one JSON response object. */
function writeJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

/**
 * Host entry. Registration deliberately mirrors dsh-whale-widget (the only
 * third-party pattern verified working on this host): apply() runs at once,
 * the route registers inside ctx.inject(['webServer','connection'], ...) with
 * a hand-rolled envelope bridge, and every request passes the host trust
 * fence (connection.requestRejection) before touching the handler. The older
 * connection.rpc.handle() path never mounted its route on this host build
 * (POST fell through to the SPA fallback resource and got HTTP 405).
 */
export async function apply(ctx, config = {}) {
  const log = getLogger(ctx)
  const handler = createRpcHandler((name) => ctx.get(name), config, log)
  let disposeRoute

  const install = (svcCtx) => {
    const route = {
      kind: 'prefix',
      path: RPC_CHANNEL,
      handler: async (req, res) => {
        // Host/Origin fence + browser authentication; whale-style delegation.
        const fence = svcCtx.connection
        if (fence && typeof fence.requestRejection === 'function') {
          let code
          try {
            code = fence.requestRejection(req)
          } catch {
            code = 403
          }
          if (code != null && code !== false) {
            writeJson(res, typeof code === 'number' ? code : 403, { error: 'unauthorized' })
            return
          }
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST' })
          res.end()
          return
        }
        const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
        if (contentType !== 'application/json') {
          res.writeHead(415)
          res.end('content type must be application/json')
          return
        }
        const envelope = await readEnvelope(req)
        if (!envelope.ok) {
          res.writeHead(envelope.status)
          res.end(envelope.detail)
          return
        }
        let result
        try {
          result = await handler(envelope.method, envelope.payload)
        } catch (error) {
          result = errorResult('internal', String(error).slice(0, 300))
        }
        writeJson(res, 200, fullResponse(envelope.rpcId, result ?? errorResult('internal', 'no result')))
      },
    }
    disposeRoute = svcCtx.webServer.register(route)
    log.info?.('bigmodel-quota: route registered at ' + RPC_CHANNEL)
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer', 'connection'], install)
  } else if (ctx.webServer?.register !== undefined) {
    install(ctx)
  }

  ctx.effect(() => async () => {
    if (typeof disposeRoute === 'function') await disposeRoute()
    cache = { at: 0, payload: undefined }
  }, 'bigmodel-quota: dispose rpc route and cache')
}

export { RPC_CHANNEL }
