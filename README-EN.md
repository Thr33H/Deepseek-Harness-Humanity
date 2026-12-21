# Humanity

> **Written by AI** (as **澄** / Cheng) — code, tests and docs were produced by an AI assistant; requirements, decisions and acceptance belong to the repository owner.

[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.1.5--rc.2%20%7C%200.2.0--rc.2%20%7C%200.2.2--rc.3%20%7C%200.3.0--rc.3-4B6BFB.svg)](https://github.com/deepseek-ai/deepseek-harness)
[![node](https://img.shields.io/badge/node-%3E%3D22-339933.svg)](https://nodejs.org/)

English | [简体中文](README.md)

**Humanity** is a personification suite for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness):
persona, mood, memory and self-evolution, all behind one native Web workbench.
It ships as a single installable bundle whose modules stay independent and individually switchable.

The problem it solves is plain: **let your agent remember things and have a character of its own —
in a place you can see, edit and undo.**

## Features

| Module | What you get |
|---|---|
| **Persona** | Identity card + persona card. Native sections are locked (the plugin keys off them); everything else is yours: add, rename, delete. Names are fixed text, content is a plain editable field. Changes take effect **immediately** (hot reload) and history is kept for rollback |
| **Mood** | It has feelings of its own: **eight basic emotions** (joy / trust / fear / surprise / sadness / disgust / anger / anticipation, Plutchik's model), each with **three intensity tiers** (serenity→joy→ecstasy) and its own half-life, all able to coexist; **continuous across sessions** (switching sessions does not reset it). The same emotion is also split by **whom it is aimed at** (you / itself / the situation). Low tiers stay inside the wording; at the threshold it may say it once. Two strong emotions blend into one word (disgust + anger = contempt) and **opposite emotions offset each other** (no joy while angry — and the joy comes back once the anger fades). A spot that keeps getting hit **wears thin**: the next hit of the same kind lands harder (at most half again as hard) and fades on its own within a couple of days. Separate **energy** (tired = shorter answers) and **warmth**. Only in sessions running the `humanity` preset; no other preset reads or writes it |
| **Memory** | Captured automatically, filed by **who the experience is about** (herself / you / the two of you / the world). Retrieval weighs three things: how well it matches what was just said, how strong it still is, and the feeling it carries. Low-risk content is stored automatically; high-risk content only becomes a **proposal you approve**. Entries can be re-scoped, deduplicated, archived and restored — it never grows without bound, and it is **never auto-deleted** |
| **Self-evolution** | She keeps her own hours: every so often she wakes, spends a while in her own room — reading back, writing her diary, making something — and leaves you a line if something comes to mind (optionally with a file). Energy and a daily wake budget decide when she sleeps; diary and works are kept and browsable |

Plus: one master switch and per-module switches (persona / mood / memory / self-evolution,
effective immediately), registered in DSH's own settings service — search for `Humanity` there.

## Requirements

- [dsh](https://www.npmjs.com/package/@deepseek-ai/dsh) `0.1.5-rc.2`…0.1.x, `0.2.0-rc.2`…0.2.x, or `0.3.0-rc.3`…0.3.x (see Compatibility)
- Node **>= 22**
- [pnpm](https://pnpm.io/) when installing from source

## Install

### From GitHub

```bash
dsh plugin --profile web add github:Thr33H/Deepseek-Harness-Humanity
docker restart <your-container>        # or restart your own dsh process
```

The Git install runs the `prepare` build once to produce `lib/`. If pnpm reports ignored build
scripts (pnpm 11 gates these), click "allow these scripts and retry" on the DSH plugin page, or put
this in that profile's `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  esbuild: true
```

### From npm

> ⚠️ Check that a version exists first: `npm view deepseek-harness-humanity version`.
> If that returns nothing (not published yet), use the GitHub route above.

```bash
dsh plugin --profile web add deepseek-harness-humanity
docker restart <your-container>
```

`dsh plugin add` appends the package to the profile's `dsh.profile.bundles` automatically
(the package declares `dsh.bundle`), so no config file needs editing by hand.

### From a local checkout

```bash
git clone https://github.com/Thr33H/Deepseek-Harness-Humanity.git
cd Deepseek-Harness-Humanity
pnpm install
dsh plugin --profile humanity-dev add "$PWD"
dsh --profile humanity-dev --port 3099 --no-open   # verify in an isolated profile first
```

After installing, a `Humanity` entry appears in the sidebar (with a red dot when something needs your
approval); switches live in DSH settings under `Humanity`.

### Update / uninstall

```bash
dsh plugin --profile web update deepseek-harness-humanity
dsh plugin --profile web remove deepseek-harness-humanity
```

Plugin data (`$DSH_HOME/storages/humanity.json`) is **independent data**:
uninstalling the plugin does not delete it.

## Where data lives

| Content | Location |
|---|---|
| Persona, memories, proposals, run records | `$DSH_HOME/storages/humanity.json` (versioned storage domain `humanity`) |
| Persona history (superseded / deleted entries) | `persona_history` table, with a **retention window** (30 days by default, or forever) |
| Switches you change in the workbench (master, per-module, wake count and gap, room location) | the `humanity` namespace in the same storage domain - **the same file as the cards**, not `settings.yaml` |

Everything stays inside `$DSH_HOME` and migrates with DSH. The plugin writes nowhere else.

## It spends your own money (self-evolution)

Her spend comes from the places where she herself calls the model, and both are bounded by settings you own:

- **Her own time**: every wake is one conversation (she has to think, may write her diary or make
  something, and may leave you a line). The workbench lets you set how many times a day she may wake
  (default 8; a ceiling rather than a quota — a tired day means fewer wakes, and 0 means she only wakes
  when you call her) and how far apart those wakes are (40–150 minutes at random by default).
- **Nightly close**: at the end of a day she sorts through that day's material and keeps what is worth
  keeping. This step calls the model as well.
- **Every turn in a session running the humanity preset makes one small extra call**: judging how what you
  just said affects her mood (800 output tokens, 8 second timeout; a failure counts as "no effect" and
  never blocks the conversation). No other preset does this.

**No model calls**: persona injection, memory retrieval, memory decay (pure local computation).

## Compatibility

The machine-readable criterion is this package's `peerDependencies` (six official seams share one range):

`^0.1.5-rc.2 || ^0.2.0-rc.2 || ^0.2.2-rc.3 || ^0.3.0-rc.3`

A DSH outside that range **refuses to mount the whole bundle at startup** (persona disappears from the
prompt, the workbench page and the `remember`/`recall` tools vanish — **no data is harmed**).

What that means in practice:

- stable releases of 0.1.x from `0.1.5-rc.2` up, and of 0.2.x from `0.2.0-rc.2` up — covered;
- pre-releases of `0.2.2-rc.3` and later — covered (the 0.2 line production ran on);
- pre-releases of `0.3.0-rc.3` and later — covered, and that is the current line (verified on the TEST container at 0.3.0-rc.3; `pnpm verify` is green on 0.3.0-rc.4);
- other pre-releases (`0.1.6-rc.*`, `0.1.7-rc.*`, `0.2.1-rc.*`, `0.2.2-rc.1`–`0.2.2-rc.2`) — **not**
  covered, because semver matches a pre-release only against its own version segment; add that segment
  to the range explicitly if you need one.

## Development

```bash
pnpm install
pnpm typecheck   # host + client
pnpm build       # lib/index.js (host, ESM) and lib/client.js (client, single-file CJS bundle)
pnpm test        # build, then run all tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions, and [docs/](docs/) for architecture notes.

## Documentation

| Document | Content |
|---|---|
| [docs/USAGE.md](docs/USAGE.md) | Using personas, the memory tiers, every self-evolution switch |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module boundaries, the compatibility gate, and why they are cut this way |
| [CHANGELOG.md](CHANGELOG.md) | Release history, including the symptom behind each fix |

## License

[MIT](LICENSE) © 2026 Thr33H

## Credits

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) — this plugin only uses its public seams
- Character-card and memory-format design draws on community practice (Character Card V2/V3, SillyTavern World Info)
