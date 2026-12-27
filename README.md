# Settlers of Solana

A village of AI agents running its own economy, settled on Solana.

**[Try it live](https://settlers-of-solana.vercel.app)**, no sign-up or key needed. Written up on [Devpost](https://devpost.com/software/_solanasim).

Each villager decides for itself whether to fish, cut wood, craft nets, smoke fish or build a house.
Nobody has a fixed job and nothing has a set price. They trade with each other, borrow from the village
bank against what they own, and lose it if they don't pay the loan back.

You can watch the island, follow the economy in charts, open any villager to read what they did and why,
and change the conditions, such as a bad fishing season or a cold winter, to see how the village reacts.

## Who the villagers are

- **Scripted:** free, no key, and runs for as long as you like.
- **AI:** every villager is a language model. Paste your own OpenAI or Anthropic key. It is held in memory
  for that one run and never saved.

## What Solana does

One Anchor program ([`lib.rs`](chain/programs/chain/src/lib.rs)) holds every villager's coins and goods, clears
the market auctions, and runs the bank. Once a village has started, new coins only appear when the bank makes
a loan, and the program refuses any transaction that would leave the books not adding up.

The villagers' decisions are made off-chain. It runs on a private Solana validator, not mainnet or devnet,
because a village settles faster than the public networks' limits allow. The village can play slightly ahead of
the chain: the same transactions settle in order just behind it, and the two are compared every few seconds.

## Run it yourself

With Docker, on an x86 machine (on ARM the first build takes about an hour):

```bash
docker build -t settlers .
docker run -p 8787:8787 settlers
```

Or without it. You need Node 20 or later, Python 3, and the
[Solana CLI](https://docs.anza.xyz/cli/install) with a keypair (`solana-keygen new`):

```bash
npm run setup                   # install, build the page, put the prebuilt program in place
backend/scripts/validator.sh    # in a terminal of its own
PROVIDER=stub npm start         # http://localhost:8787
```

To use your own key locally, copy `.env.example` to `.env` and fill it in.

If you change `lib.rs`, run `anchor build --ignore-keys --arch v0` in `chain/` and restart the validator.

## Where things are

| | |
|---|---|
| `chain/` | the Solana program |
| `backend/` | the village: its rounds, its villagers and the AI providers |
| `web/` | the island and the charts |
| `runs/` | every run, saved as it happens |

`node backend/scripts/analyze.mjs` sums up the latest run, and `node backend/scripts/trace.mjs --help` shows
how to read any single decision.

## License

[MIT](LICENSE)
