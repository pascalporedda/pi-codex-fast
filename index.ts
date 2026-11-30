import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanupSessionResources } from '@earendil-works/pi-ai'
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent'

type Model = NonNullable<ExtensionContext['model']>

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function supportsFast (model: Model | undefined): model is Model {
  if (!model || !/^[a-zA-Z0-9._-]+$/.test(model.id)) return false
  return (model.provider === 'openai' && model.api === 'openai-responses' &&
    model.baseUrl === 'https://api.openai.com/v1') ||
    (model.provider === 'openai-codex' && model.api === 'openai-codex-responses' &&
      model.baseUrl === 'https://chatgpt.com/backend-api')
}

function supportsCodex (model: Model | undefined): model is Model {
  return supportsFast(model) && model.api === 'openai-codex-responses'
}

export default function personalCodexFast (pi: ExtensionAPI) {
  const configPath = join(getAgentDir(), 'personal-codex-fast.json')
  let enabled = false
  let observed = 'not yet requested'
  let codexRoutingDirty = true

  function status (ctx: ExtensionContext): string {
    if (!supportsFast(ctx.model)) {
      return enabled ? 'fast unavailable | REQUESTED priority (not sent) | OBSERVED n/a' : 'fast off | OBSERVED n/a'
    }
    return `fast ${enabled ? 'on' : 'off'} | REQUESTED ${enabled ? 'priority' : 'default'} | OBSERVED ${observed}`
  }

  function refresh (ctx: ExtensionContext) {
    if (!ctx.hasUI) return
    if (!supportsFast(ctx.model)) {
      ctx.ui.setStatus('personal-codex-fast', enabled ? 'fast unavailable' : undefined)
      return
    }
    const observation = ['not yet requested', 'pending', 'not reported', 'request failed', 'request aborted'].includes(observed)
      ? observed : `server: ${observed}`
    ctx.ui.setStatus('personal-codex-fast', enabled ? `fast on · ${observation}` : 'fast off')
  }

  function report (ctx: ExtensionContext, message: string, error = false) {
    if (ctx.hasUI) ctx.ui.notify(message, error ? 'error' : 'info')
    else console.error(`[personal-codex-fast] ${message}`)
  }

  function clearCodexResources (ctx: ExtensionContext) {
    try {
      cleanupSessionResources(ctx.sessionManager.getSessionId())
      codexRoutingDirty = false
    } catch {
      enabled = false
      report(ctx, 'Could not clear current session resources. Fast is off.', true)
      refresh(ctx)
    }
  }

  async function save (next: boolean) {
    await mkdir(getAgentDir(), { recursive: true })
    const temporaryPath = `${configPath}.${randomUUID()}.tmp`
    try {
      await writeFile(temporaryPath, `${JSON.stringify({ enabled: next })}\n`, { mode: 0o600, flag: 'wx' })
      await rename(temporaryPath, configPath)
    } finally {
      await rm(temporaryPath, { force: true })
    }
  }

  pi.registerFlag('fast', {
    description: 'Request OpenAI priority for this process at startup (does not save)',
    type: 'boolean',
    default: false,
  })

  pi.registerCommand('fast', {
    description: 'Toggle OpenAI priority, or use on, off, status',
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase()
      if (!['', 'on', 'off', 'status'].includes(action)) {
        report(ctx, 'Usage: /fast [on|off|status]')
        return
      }
      if (action === 'status') {
        report(ctx, status(ctx))
        return
      }
      await ctx.waitForIdle()
      const next = action === '' ? !enabled : action === 'on'
      try {
        if (supportsCodex(ctx.model)) cleanupSessionResources(ctx.sessionManager.getSessionId())
        await save(next)
        codexRoutingDirty = !supportsCodex(ctx.model)
        enabled = next
        observed = 'not yet requested'
        refresh(ctx)
        report(ctx, status(ctx))
      } catch {
        report(ctx, `Fast setting did not change. Could not clear session resources or save ${configPath}.`, true)
      }
    },
  })

  pi.on('session_start', async (event, ctx) => {
    enabled = false
    observed = 'not yet requested'
    let configValid = true
    try {
      const config: unknown = JSON.parse(await readFile(configPath, 'utf8'))
      if (!isRecord(config) || typeof config.enabled !== 'boolean') throw new Error('Invalid fast config')
      enabled = config.enabled
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') {
        configValid = false
        report(ctx, `Could not read ${configPath}. Fast is off. Use /fast on or /fast off to replace the file.`, true)
      }
    }
    if (configValid && event.reason === 'startup' && pi.getFlag('fast') === true) enabled = true
    if (supportsCodex(ctx.model)) clearCodexResources(ctx)
    refresh(ctx)
  })

  pi.on('model_select', (_event, ctx) => {
    observed = 'not yet requested'
    codexRoutingDirty = true
    if (supportsCodex(ctx.model) && ctx.isIdle()) clearCodexResources(ctx)
    refresh(ctx)
  })

  pi.on('before_provider_headers', (event, ctx) => {
    if (!supportsCodex(ctx.model)) return
    if (codexRoutingDirty) clearCodexResources(ctx)
    for (const name of Object.keys(event.headers)) {
      if (name.toLowerCase() === 'x-codex-routing-hint') event.headers[name] = null
    }
    event.headers['x-codex-routing-hint'] = `model=${ctx.model.id}${enabled ? ';tier=priority' : ''}`
  })

  pi.on('before_provider_request', (event, ctx) => {
    observed = 'not yet requested'
    if (!supportsFast(ctx.model)) {
      refresh(ctx)
      return
    }
    if (!isRecord(event.payload) || event.payload.model !== ctx.model.id) return
    observed = 'pending'
    refresh(ctx)
    return { ...event.payload, service_tier: enabled ? 'priority' : 'default' }
  })

  pi.on('provider_stream_event', (event, ctx) => {
    if (!supportsFast(ctx.model) || event.provider !== ctx.model.provider ||
      event.api !== ctx.model.api || event.model !== ctx.model.id) return
    if (!isRecord(event.data) ||
      (event.data.type !== 'response.done' && event.data.type !== 'response.completed')) return
    const response = event.data.response
    const tier = isRecord(response) ? response.service_tier : undefined
    observed = typeof tier === 'string' && /^[a-z_]{1,32}$/.test(tier) ? tier : 'not reported'
    refresh(ctx)
  })

  pi.on('message_end', (event, ctx) => {
    const message = event.message
    if (!supportsFast(ctx.model) || message.role !== 'assistant' ||
      message.provider !== ctx.model.provider || message.api !== ctx.model.api || message.model !== ctx.model.id) return
    if (message.stopReason !== 'error' && message.stopReason !== 'aborted') return
    observed = message.stopReason === 'error' ? 'request failed' : 'request aborted'
    refresh(ctx)
  })
}

