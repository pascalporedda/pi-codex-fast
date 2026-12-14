import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanupSessionResources } from '@earendil-works/pi-ai'
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent'

type Model = NonNullable<ExtensionContext['model']>
const serviceTiers = { standard: 'default', fast: 'priority', ultrafast: 'ultrafast' } as const
type Speed = keyof typeof serviceTiers

const ultrafastModels = new Set(['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-6.1-sol'])

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function supportsOpenAI (model: Model | undefined): model is Model {
  if (!model || !/^[a-zA-Z0-9._-]+$/.test(model.id)) return false
  return (model.provider === 'openai' && model.api === 'openai-responses' &&
    model.baseUrl === 'https://api.openai.com/v1') ||
    (model.provider === 'openai-codex' && model.api === 'openai-codex-responses' &&
      model.baseUrl === 'https://chatgpt.com/backend-api')
}

function supportsCodex (model: Model | undefined): model is Model {
  return supportsOpenAI(model) && model.api === 'openai-codex-responses'
}

function supportsUltrafast (model: Model | undefined): boolean {
  return supportsOpenAI(model) && ultrafastModels.has(model.id)
}

export default function personalCodexFast (pi: ExtensionAPI) {
  const configPath = join(getAgentDir(), 'personal-codex-fast.json')
  let speed: Speed = 'standard'
  let observed = 'not yet requested'
  let codexRoutingDirty = true

  function requestedTier (model: Model) {
    return speed === 'ultrafast' && !supportsUltrafast(model) ? 'default' : serviceTiers[speed]
  }

  function speedLabel (model: Model | undefined) {
    if (speed === 'standard') return 'standard'
    if (!supportsOpenAI(model) || requestedTier(model) === 'default') return `${speed} unavailable`
    return `${speed} on`
  }

  function status (ctx: ExtensionContext): string {
    const label = speedLabel(ctx.model)
    if (!supportsOpenAI(ctx.model)) return `${label} | REQUESTED n/a | OBSERVED n/a`
    return `${label} | REQUESTED ${requestedTier(ctx.model)} | OBSERVED ${observed}`
  }

  function refresh (ctx: ExtensionContext) {
    if (!ctx.hasUI) return
    const label = speedLabel(ctx.model)
    if (!supportsOpenAI(ctx.model)) {
      ctx.ui.setStatus('personal-codex-fast', speed === 'standard' ? undefined : label)
      return
    }
    const observation = ['not yet requested', 'pending', 'not reported', 'request failed', 'request aborted'].includes(observed)
      ? observed : `server: ${observed}`
    ctx.ui.setStatus('personal-codex-fast', requestedTier(ctx.model) === 'default' ? label : `${label} · ${observation}`)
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
      speed = 'standard'
      report(ctx, 'Could not clear current session resources. Speed is set to Standard.', true)
      refresh(ctx)
    }
  }

  async function save (next: Speed) {
    await mkdir(getAgentDir(), { recursive: true })
    const temporaryPath = `${configPath}.${randomUUID()}.tmp`
    try {
      await writeFile(temporaryPath, `${JSON.stringify({ speed: next })}\n`, { mode: 0o600, flag: 'wx' })
      await rename(temporaryPath, configPath)
    } finally {
      await rm(temporaryPath, { force: true })
    }
  }

  for (const mode of ['fast', 'ultrafast'] as const) {
    pi.registerFlag(mode, {
      description: `Request OpenAI ${serviceTiers[mode]} at startup (does not save)`,
      type: 'boolean',
      default: false,
    })

    pi.registerCommand(mode, {
      description: `Toggle OpenAI ${serviceTiers[mode]}, or use on, off, status`,
      handler: async (args, ctx) => {
        const action = args.trim().toLowerCase()
        if (!['', 'on', 'off', 'status'].includes(action)) {
          report(ctx, `Usage: /${mode} [on|off|status]`)
          return
        }
        if (action === 'status') {
          report(ctx, status(ctx))
          return
        }
        await ctx.waitForIdle()
        if (action === 'off' && speed !== 'standard' && speed !== mode) {
          report(ctx, status(ctx))
          return
        }
        const next = action === 'off' || (action === '' && speed === mode) ? 'standard' : mode
        if (next === 'ultrafast' && !supportsUltrafast(ctx.model)) {
          report(ctx, 'Ultrafast is not available on the current model or route.', true)
          return
        }
        try {
          if (supportsCodex(ctx.model)) cleanupSessionResources(ctx.sessionManager.getSessionId())
          await save(next)
          codexRoutingDirty = !supportsCodex(ctx.model)
          speed = next
          observed = 'not yet requested'
          refresh(ctx)
          report(ctx, status(ctx))
        } catch {
          report(ctx, `Speed setting did not change. Could not clear session resources or save ${configPath}.`, true)
        }
      },
    })
  }

  pi.on('session_start', async (event, ctx) => {
    speed = 'standard'
    observed = 'not yet requested'
    let configValid = true
    try {
      const config: unknown = JSON.parse(await readFile(configPath, 'utf8'))
      if (!isRecord(config)) throw new Error('Invalid speed config')
      if (config.speed === 'standard' || config.speed === 'fast' || config.speed === 'ultrafast') speed = config.speed
      else if (!('speed' in config) && typeof config.enabled === 'boolean') speed = config.enabled ? 'fast' : 'standard'
      else throw new Error('Invalid speed config')
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') {
        configValid = false
        report(ctx, `Could not read ${configPath}. Speed is set to Standard. Use /fast on or /fast off to replace the file.`, true)
      }
    }
    if (configValid && event.reason === 'startup') {
      const fast = pi.getFlag('fast') === true
      const ultrafast = pi.getFlag('ultrafast') === true
      if (fast && ultrafast) {
        speed = 'standard'
        report(ctx, 'Use only one of --fast and --ultrafast. Speed is set to Standard.', true)
      } else if (ultrafast) speed = 'ultrafast'
      else if (fast) speed = 'fast'
    }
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
    const tier = requestedTier(ctx.model)
    event.headers['x-codex-routing-hint'] = `model=${ctx.model.id}${tier === 'default' ? '' : `;tier=${tier}`}`
  })

  pi.on('before_provider_request', (event, ctx) => {
    observed = 'not yet requested'
    if (!supportsOpenAI(ctx.model)) {
      refresh(ctx)
      return
    }
    if (!isRecord(event.payload) || event.payload.model !== ctx.model.id) return
    observed = 'pending'
    refresh(ctx)
    return { ...event.payload, service_tier: requestedTier(ctx.model) }
  })

  pi.on('provider_stream_event', (event, ctx) => {
    if (!supportsOpenAI(ctx.model) || event.provider !== ctx.model.provider ||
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
    if (!supportsOpenAI(ctx.model) || message.role !== 'assistant' ||
      message.provider !== ctx.model.provider || message.api !== ctx.model.api || message.model !== ctx.model.id) return
    if (message.stopReason !== 'error' && message.stopReason !== 'aborted') return
    observed = message.stopReason === 'error' ? 'request failed' : 'request aborted'
    refresh(ctx)
  })
}

