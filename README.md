# Codex Fast

A [Pi](https://pi.dev) extension for toggling OpenAI priority processing.
It requests a service tier and shows what the server actually reported, so a
request for fast processing is not confused with confirmation that it was used.

## Install

From an existing local checkout, run:

```bash
pi install /path/to/pi-codex-fast
```

Replace the path with your checkout's actual location. Pi loads local packages
in place without copying them. Local installation needs no npm or GitHub
publication.

Add `--local` (`-l`) to write the package to project settings instead of personal
settings. To try it for one run without installing, from the package directory:

```bash
pi -e .
```

Remove it with `pi remove /path/to/pi-codex-fast`.

If you already have the standalone `codex-fast` extension in your Pi extensions
directory, remove or move that copy out of the extensions directory before
loading this package. Otherwise `/fast`, its flag, and hooks register twice.

## Usage

- **/fast on** requests priority processing and saves the setting.
- **/fast off** explicitly requests the default tier and saves the setting.
- **/fast status** reports the requested and observed tiers without changing them.
- **/fast** toggles the setting and saves it.

The status line shows whether fast is on and, while enabled, the last observed
server tier or request state. `/fast status` shows both requested and observed
values. Before a response arrives, the observation can be `not yet requested`
or `pending`; responses without a tier show `not reported`. Errors and aborts
are reported separately.

You can also start Pi with `--fast` to enable it for that process at startup
without saving. This overrides a valid saved off setting, but not a broken
configuration file. New or resumed sessions reload the saved setting.

## Supported routes

The extension only changes requests using these official OpenAI routes:

| Provider | API | Base URL |
|---|---|---|
| `openai` | `openai-responses` | `https://api.openai.com/v1` |
| `openai-codex` | `openai-codex-responses` | `https://chatgpt.com/backend-api` |

This covers Pi's native OpenAI Responses route and its legacy Codex Responses
route. Custom providers, proxies, other APIs, and other base URLs are left
untouched. Model IDs must contain only letters, numbers, dots, underscores,
or hyphens. Availability of priority processing still depends on the model
and account; matching a route does not guarantee eligibility.

On matching requests, the extension sets `service_tier` to `priority` when on
and `default` when off. On the Codex route it also clears cached session
resources at startup, model changes, and toggles so old routing state is not
reused. It replaces existing `x-codex-routing-hint` headers with the current
model and, when enabled, `tier=priority`. If resource cleanup fails during
session startup, a model change, or the routing hook, it reports an error and
disables fast mode for safety. If cleanup or saving fails during a `/fast`
toggle, it reports an error and leaves the running setting unchanged.

**Requested is not observed.** The observed value comes from `service_tier` in
the server's completed response event. A server can report `default` even when
priority was requested. Missing observations are not proof of either tier, and
this extension does not guarantee a speedup.

Priority processing can cost more than standard processing. Check OpenAI's
[current documentation](https://developers.openai.com/api/docs/guides/priority-processing)
and [pricing](https://developers.openai.com/api/docs/pricing) for model support,
account eligibility, and billing rather than assuming a fixed multiplier.

## Configuration

Fast starts **off** when there is no saved configuration. `/fast on`,
`/fast off`, and the bare toggle persist the setting in
`~/.pi/agent/personal-codex-fast.json`, or
`$PI_CODING_AGENT_DIR/personal-codex-fast.json` if `PI_CODING_AGENT_DIR` is set:

```json
{"enabled": true}
```

The original filename is retained so existing standalone-extension settings
continue to work. The file is read when a session starts, including new and
resumed sessions. Changes are saved atomically outside the package directory.
If the file cannot be read or does not contain a boolean `enabled`, fast stays
off and an error is reported. Use `/fast on` or `/fast off` to replace it.

## Verification

In six paired native-route benchmarks on Pi 1.5.1 with GPT-6.1 Sol (12 longer
responses, each in a fresh process), fast mode won five pairs with a median
paired speedup of **1.37×**. The latest three pairs measured 1.50×, 1.31×, and
1.35×. The earlier slow-priority outlier (0.197×) is included, not discarded.
The raw server responses reported `default`, including when priority was
requested, so these timings do not confirm that priority processing was used.
These are limited observations, not a latency or speedup guarantee.

## Development

Requires Node.js 22.19 or newer; type checking was verified with Node.js
24.22.1 and Pi 1.5.1.

```bash
npm ci
npm run check   # tsc --noEmit
pi -e .         # load this checkout for one session
```

There is no build step or unit test suite. Pi loads `index.ts` directly.
`@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` come from Pi at
runtime. They are declared as `peerDependencies` with a `*` range and pinned
in `devDependencies` only for type checking, alongside TypeScript and Node.js
types. There are no runtime dependencies bundled with this package.

## License

[MIT](LICENSE) © Pascal Poredda
