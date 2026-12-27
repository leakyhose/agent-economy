# Settlers of Solana — notes for AI agents working in this repo

A village of LLM agents running a market economy; every trade, loan and coin settles on one
Anchor program. `README.md` is the overview and setup. Working notes with design decisions
and what was rejected are in the repo root (`CONTEXT.md`, `FUTURE_PLAN.md`, `FIX_PLAN.md`);
they are gitignored, may be absent, and are partly stale — the code and README win.

## Reading what a villager was shown and why it acted

When asked to evaluate agent decision-making, do not parse `events.jsonl` by hand (a long
run is hundreds of MB). Use the trace script:

```bash
node backend/scripts/trace.mjs --help
node backend/scripts/trace.mjs                                   # latest run, first 5 decisions in full
node backend/scripts/trace.mjs runs/<timestamp> --agent Holliver --round 40-44
node backend/scripts/trace.mjs --tool borrow --rejected --limit 3      # refused borrows
node backend/scripts/trace.mjs --outcome timeout --list                # one line each
node backend/scripts/trace.mjs --grep foreclos --brief                 # search; skip the long context
node backend/scripts/trace.mjs --round 12 --prompt                     # system prompt + tools in force
node backend/scripts/trace.mjs --agent 3 --json                        # machine-readable
```

For each decision it prints four parts:

| Section | What it is | Source field in `events.jsonl` (`type: "decision"`) |
|---|---|---|
| WHAT IT SAW | the full per-turn observation the model was given | `saw` |
| ITS REASONING | the model's own thinking text, only if the provider returns it | `reasoning` |
| WHAT IT DID | every tool call, its arguments, the reply, and `✗ REJECTED` | `actions`, `thought`, `activity`, `orders` |
| WHAT HAPPENED | trades, loans, foreclosure and the villager's state after the round settled | the same round's `type: "round"` event |

Things to know when judging a decision:

- **`thought` / "stated reason" is not a reasoning trace.** It is the one-sentence `reason`
  the model writes as a tool argument. OpenAI runs have reasoning switched off, so that is
  all there is. A reasoning model's own thinking is logged and shown under ITS REASONING
  when its provider returns it (expected for gpt-oss on DeepInfra; not yet confirmed).
- **The system prompt and tool descriptions** are logged as `type: "prompt"` events at the
  start of a run and whenever a dashboard dial rewrites them. Runs from before 2026-10-03
  have none; `backend/src/brains/prompt.mjs` rebuilds it from the config in `meta.json`.
- **"orders sent to market" includes automatic ones.** Each villager has a stall and a
  shopping list: standing plans that post and reprice orders every round with no model call
  (`world.mjs` `endDecision`). Only the `place_order` calls listed
  under WHAT IT DID are the model's own choices.
- **`kept` / outcome `timeout` / `no answer`** mean the model did not decide that round: the
  villager repeated its best available job. A run where most decisions look like this was
  not really run by the model — check `final.json` → `llm` (`calls`, `rateLimited`,
  `timedOut`) before drawing conclusions from it.
- `backend/scripts/analyze.mjs [run]` gives the whole-run summary (prices, GDP, loans,
  invariants); trace is for individual decisions.

## Comparing runs (model or setting A/B tests)

```bash
PROVIDER=openai AGENTS=30 RUN_ROUNDS=100 OPEN_BROWSER=0 node backend/src/server.mjs   # headless, fixed length
node backend/scripts/compare.mjs runs/<a> runs/<b> [...] --rounds 100                 # side-by-side table
```

`node backend/scripts/macro.mjs [runs/<a> ...]` prints one run as 10-round windows (prices, shifts by
job, made and sold, hunger, money and credit, crafters at their trade) — the table to read a
comparative-statics test off. Two env vars move the dashboard's dials (keys as in `tunables.mjs`)
in a headless run:

```bash
DIALS='LEARN=0,BANK.RATE_PER_ROUND=0.002'   # set before the village is born
SCHEDULE='61:CATCH=0.6;81:CATCH=1'          # pulled as that round is decided
```

With no dials touched, prices in a model's 100 rounds hold a level only since smoked fish was added (2026-10-04); before
it, output grew against a fixed money supply and the index fell all run. Borrowing does not
respond to the interest rate (0.2%, 0.79% and 2.5% a round gave about the same lending).

Two free checks on the scripted villagers (`PROVIDER=stub`, `brains/stub.mjs` and `voice.mjs`). Run
both after touching either file, and judge on several seeds, since one run is noisy:

```bash
node backend/scripts/watch.mjs runs/<a> [runs/<b>] --show   # what a viewer would notice; works on model runs too
node backend/scripts/signs.mjs [--only famine,cold]         # shock one dial, check which way things move (needs the validator)
STUB_PACE=0.0001 node backend/scripts/signs.mjs --seeds 12345,7,42,99,5,2024   # the same, run ahead of the chain: minutes become seconds, and a busy machine cannot spoil it
```

Change one thing per run: `PROVIDER`, `MODEL`, `REASONING_EFFORT` (none | low | medium | high)
or `SERVICE_TIER`. Keep `AGENTS`, `SEED` and the dials the same, and cap by `RUN_ROUNDS`, not
time. Two identical gpt-6-luna runs on 2026-10-04 agreed closely (houses 157 vs 159, price
index 0.53 vs 0.54), so differences much larger than that are real.

## Where things are

- `backend/src/server.mjs` — the front door: serves `web/dist`, and gives each visitor (a cookie) a
  village of their own by running `game.mjs` as a child process. The dials are process-wide, which
  is why each village needs its own. With `RUN_ROUNDS` or `RUN_SECONDS` it runs one village headless.
- `backend/src/game.mjs` — one village: its clock, `/state`, `/agent`, `/tunables`, `/events`.
- `web/src/ui/` — the page (React), in two views switched in the header: Island (`/`), the 3D island with
  almost nothing on it, and Economy (`/economy`), the numbers with a small live picture of the same island.
  `App.jsx` lays both out, `Indicators.jsx`, `Band.jsx` and `Records.jsx` (figures, charts, tables) read
  `measures.js`, `Panels.jsx` is one villager, place or market, `Menu.jsx` the start. `ui.css` holds the
  tokens, `words.js` names and colours things,
  `turns.js` turns a villager's log into sentences.
- `web/src/island/` — the island, a custom element mounted once and moved between the views (`island3d.js`:
  camera, labels, input; `inset` is the small picture). `land.js` is the ground and `layout.js` where
  everything stands: each job has several sites, spread over the whole island. `scenery.js` draws them,
  `outline.js` draws a line round a place (nothing is written on the scene but the name of what is pointed at or followed: the places are named in the bar under it, `Places.jsx`),
  `crowd.js`, `trail.js` and `work.js` walk the villagers and give them something to do with their hands.
  A villager is only ever shown doing the job they are really doing (at top speed, one they did in the last second
  or so), and a counter holds what is for sale. `town.js` draws one home for every house there is: a plot each, then
  storeys on top of one another, dark where the bank holds it. `stores.js` stacks the village's timber, smoked fish
  and nets on the beach, a thing for so many. `scenery.drawn()` says what is on the screen, to hold against `/state`.
- On screen: every good and job has one colour, the same on the island and in charts, where a plain
  square of it is the key; no icons or emoji anywhere. Text stays in ink, and the accent marks only what can be pressed or is chosen. No headline sentences, no italics,
  nothing under 14px (chart ticks 13px), no helper text that the layout can say instead.
- `backend/src/tools.mjs` — the tools a villager can call and `describe()`, which builds `saw`.
- `backend/src/brains/prompt.mjs` — the system prompt. Ground rule: give true information
  and real economics, never steer the result.
- `backend/src/brains/providers.mjs` — model providers (`PROVIDER=stub | openai | deepinfra`,
  or any OpenAI-compatible endpoint via env); `chat.mjs` is the shared decision loop.
- `backend/src/world.mjs` — the round: shifts, meals, spoilage, the market, the bank.
- Speed: `POST /speed { at: 0 to 1 }` (scripted villages only, `game.mjs` `setSpeed`) shortens the wait before a
  scripted villager answers, on one clock (`stub.mjs` `waiter`) that keeps the order they answer in, so the economy
  is the same at any speed. At 1 there is no wait: a round takes about 25 ms of CPU with 30 villagers and 60 with
  100 (40 of it on the main thread). Under 0.7 s a round the page gets the latest news ten times a second and
  `events.jsonl` leaves out `order`, `activity` and the like.
- `backend/src/ahead.mjs` — why the chain does not set the pace. The village plays against a copy of the program's
  arithmetic, and the same instructions follow to the chain in order, packed, at most 40 rounds behind. `turn` in
  `lib.rs` opens each transaction: it runs in its numbered place or not at all, and counts loans in rounds, not slots.
  Every 5 s and at the end the ledger and every purse are read back and compared with the copy. **A change to the
  arithmetic in `lib.rs` must be made in `ahead.mjs` too**, or that comparison fails and says so. A slot (200 ms at
  `TICKS_PER_SLOT=32`) settles at most `IN_FLIGHT` transactions, and `offer` must reckon their cost as the validator
  does or they run out of turn. Headless runs (`RUN_ROUNDS`) and public clusters still wait for each round's
  transactions; `STUB_PACE=0.0001` makes a headless run go ahead as well. `AHEAD_DEBUG=1` prints what had to be sent again.
- `MAX_ROUNDS` ends a hosted village on somebody's key. A scripted one has no last round: it goes on until it is stopped
  or its page has been closed for two minutes. So nothing may grow with its age: the charts draw `W.life`, at most
  400 rows, each an average of so many rounds; `events.jsonl` keeps one round in a hundred past `LOG_FULL_MB` (200) and stops at
  twice that (headless runs are logged whole). The validator's ledger grows by up to 90 MB a minute until RocksDB flushes its 4 GB log;
  under `DISK_LOW_MB` (1000) of free disk every village is saved and stopped, and the ledger deleted.
- Prices in a long scripted run fall from about 1 to 0.2 by round 500, then go up and down between 0.2 and 1 with credit. The
  villagers' idea of "few coins" follows the cost of living (`level`, `stub.mjs`); with fixed sums they all felt broke
  once prices had fallen, sold their houses, and by round 1,000 nobody borrowed or bought.
- Data sent: the public site's traffic goes through Vercel's free plan (100 GB a month), so `/events` is gzipped as it goes,
  `store.js` asks `/state` only for the rows of `life` it does not have (`?since=`), and a hidden tab does not poll.
- `backend/src/tunables.mjs` — the dashboard's dials.
- `chain/programs/chain/src/lib.rs` — the Anchor program. Rebuild (`anchor build`) and
  restart the validator after any change, or every settle fails. On ARM, and for the 2.2 validator, that is
  `anchor build --ignore-keys --arch v0`: a plain build makes a newer format the validator cannot load. Copy the build and its IDL to `chain/prebuilt` too (Dockerfile).

## Running

A village needs the local validator (`backend/scripts/validator.sh`, its own terminal).
`npm run setup` installs everything and puts `chain/prebuilt` in place of
a build. The public site, https://settlers-of-solana.vercel.app, is a Vercel project that only passes every request on
to a container built from `main` by the `Dockerfile`; merging does not deploy it.

`PROVIDER=stub` is free. Paid runs cost real money: keep them short, and never start one
without being asked.
