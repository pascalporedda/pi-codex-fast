# Codex Fast

A [Pi](https://pi.dev) extension for OpenAI Fast and Ultrafast modes.
It shows the requested tier and the tier the server reports separately.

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

- **`/fast`** selects Fast. **`/ultrafast`** selects Ultrafast. Repeat the active command to return to Standard.
- Add **`on`** to select a mode without toggling it off. Add **`off`** to return to Standard if that mode is selected.
- **`/fast status`** and **`/ultrafast status`** show the requested and observed tiers without changing the setting.

Fast and Ultrafast cannot be active at the same time. Pi saves the selected
mode. The footer shows the mode and, while Fast or Ultrafast is active, the
last reported tier or request state. Responses without a tier show `not reported`.

Start Pi with `--fast` or `--ultrafast` to override the saved setting at startup
without saving. If you use both flags, Pi uses Standard and reports an error.
Neither flag overrides an invalid configuration file. New or resumed sessions
read the saved setting.

## Supported routes

The extension only changes requests using these official OpenAI routes:

| Provider       | API                      | Base URL                          |
| -------------- | ------------------------ | --------------------------------- |
| `openai`       | `openai-responses`       | `https://api.openai.com/v1`       |
| `openai-codex` | `openai-codex-responses` | `https://chatgpt.com/backend-api` |

This covers Pi's native OpenAI Responses route and its legacy Codex Responses
route. Custom providers, proxies, other APIs, and other base URLs are left
untouched. Model IDs must contain only letters, numbers, dots, underscores,
or hyphens. Fast availability depends on the model and account.

[OpenAI lists four Ultrafast models](https://developers.openai.com/api/docs/guides/ultrafast-mode):
`gpt-6.2-astra`, `gpt-6.2-sol`, `gpt-6-astra`, and `gpt-6.1-sol`.
[Codex plan and workspace restrictions](https://developers.openai.com/codex/speed)
also apply. If you switch to an unsupported model, the footer shows
`ultrafast unavailable`. Pi uses Standard on official OpenAI routes and leaves
other routes unchanged. Ultrafast resumes when you switch back to a supported model.

On matching requests, the extension sets `service_tier` to `default`,
`priority`, or `ultrafast`. On the Codex route it also sends the selected
non-default tier in `x-codex-routing-hint` and clears cached session resources
at startup, on model changes, and when you change speed. If resource cleanup
fails outside a speed command, the extension reports an error and selects
Standard. If cleanup or saving fails during a command, the running setting
stays unchanged.

**Requested is not observed.** The observed value comes from `service_tier` in
the server's completed response event. Codex can report `default` even when
Fast or Ultrafast was requested. The report does not guarantee a speedup or
confirm billing.

Fast and Ultrafast can cost more than Standard. Check OpenAI's
[current documentation](https://developers.openai.com/api/docs/guides/priority-processing)
and [pricing](https://developers.openai.com/api/docs/pricing) for model support,
account eligibility, and billing rather than assuming a fixed multiplier.

## Configuration

Pi starts in **Standard** when there is no saved configuration. The extension
saves the setting to `~/.pi/agent/personal-codex-fast.json`, or to the same
filename in your configured Pi agent directory:

```json
{ "speed": "ultrafast" }
```

Valid values are `standard`, `fast`, and `ultrafast`. Existing `enabled`
settings still work and update the next time you save. If the file cannot be
read or is invalid, Pi uses Standard and reports an error. Use `/fast on` or
`/fast off` to replace the file.

## Verification

In six paired native-route benchmarks on Pi 1.5.1 with GPT-6.1 Sol (12 longer
responses, each in a fresh process), fast mode won five pairs with a median
paired speedup of **1.37×**. The latest three pairs measured 1.50×, 1.31×, and
1.35×. The earlier slow-priority outlier (0.197×) is included, not discarded.
The raw server responses reported `default`, including when priority was
requested, so these timings do not confirm that priority processing was used.
These are limited observations, not a latency or speedup guarantee.

## Development

Use Vite+ and Node.js 26.15.1, pinned in `.node-version`.

```bash
vp install
vp check         # format, lint, and type checks
vp test run      # no tests yet
pi -e .          # load this checkout for one session
```

There is no build step or unit test suite. Pi loads `index.ts` directly.
`@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` come from Pi at
runtime. They are declared as `peerDependencies` with a `*` range and pinned
in `devDependencies` for local checks. There are no runtime dependencies
bundled with this package.

## License

[MIT](LICENSE) © Pascal Poredda
