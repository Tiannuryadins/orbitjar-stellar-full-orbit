# OrbitJar 🫙 — Tabungan Bersama on Stellar

**Goal-based group savings jars for Indonesia's arisan culture, enforced by a Soroban smart contract instead of one trusted treasurer.**

Built for **Stellar Hacks: Full Orbit** · Stellar testnet · MIT

**Live on Stellar testnet**
- Contract: `CBS7V5QFSM3RIZRC7VOUXMVB3XEKKU2VQBAWNZPYXUGMZZOVGA7PAFCW` ([explorer](https://stellar.expert/explorer/testnet/contract/CBS7V5QFSM3RIZRC7VOUXMVB3XEKKU2VQBAWNZPYXUGMZZOVGA7PAFCW))
- Deploy tx: `f77d231fc0dbbe1972f757c2920e3138a46118c4e9407d6f8f2790f73fd11b12`
- create_jar tx: `949a43eb5730edd15e03224026f1cf34b0a26f381b639339a2a237f425d2f1f2` · contribute tx: `c1322152e9e3775202113824f991f113ed53a1ff1af18cf8674fc127b0878461`

## The problem

Indonesia runs on *gotong royong* (mutual cooperation). Millions of families,
neighbourhoods (RT/RW), office teams, school classes and communities save
together through **arisan** (rotating savings groups) and **tabungan bersama**
(shared savings) — for qurban, mudik lebaran bus charters, wedding tents,
sound systems, class trips.

The weak point is always the same: **one treasurer holds all the cash**, tracked
in a notebook or a chat thread nobody else can audit. Money gets "borrowed",
records get lost, groups fall apart over suspicion — not over the amount.

## The product

OrbitJar turns the shared jar into a Soroban contract on Stellar:

1. **Create** — anyone opens a jar with a name, an XLM goal and a deadline.
2. **Contribute** — group members chip in from their phones. Every deposit is a
   public Stellar transaction; the jar balance is verifiable by anyone, anytime.
3. **Goal reached** — the beneficiary releases the full jar. No treasurer, no notebook.
4. **Deadline missed** — anyone can trigger a refund that repays every
   contributor in full, by contract rule. Nobody can run off with a half-filled jar.

Why Stellar fits: near-zero fees make small, frequent contributions (the arisan
pattern: Rp10–50 ribu at a time) economical; 5-second finality feels like a
bank transfer confirmation; and Soroban gives the jar programmable rules
(goal / deadline / refund) that a plain multisig cannot.

## Try it in one command

The frontend is fully static (vanilla JS + `@stellar/stellar-sdk` via CDN).
No build step, no install:

```bash
cd web && python3 -m http.server 8000
# then open http://localhost:8000
```

or, if you prefer Node:

```bash
npx serve web
```

**Zero-setup demo:** until a contract ID is configured (see below), the app
runs in demo mode with seeded jars (arisan RT, qurban savings, mudik bus,
community laptop) stored in your browser — create, contribute, reach a goal
and release, all without a wallet extension. For the on-chain flow, click
**Connect wallet → Use one-tap demo wallet**: a testnet keypair is generated
in your browser and funded by Friendbot, or connect **Freighter** if you have it.

> Demo keys are testnet-only and stored in localStorage. Never send real funds to them.

## Going on-chain

1. Build & deploy the Soroban contract in [`contracts/`](contracts/) to testnet
   (see that folder for the contract source and deploy commands).
2. Paste the deployed contract ID into [`web/config.js`](web/config.js):

   ```js
   contractId: "CABC...XYZ",   // replaces REPLACE_WITH_DEPLOYED_CONTRACT_ID
   ```

3. Reload. The same UI now reads jars via Soroban RPC simulation and writes
   (`create_jar`, `contribute`, `release`, `refund`) as signed transactions,
   with stellar.expert links for every confirmed tx.

### Contract interface the frontend calls

Amounts are `i128` stroops (1 XLM = 10⁷ stroops); deadlines are unix seconds.

| Function | Signature | Notes |
|---|---|---|
| `create_jar` | `(creator: Address, beneficiary: Address, goal: i128, deadline: u64) -> u64` | returns jar id |
| `contribute` | `(id: u64, from: Address, amount: i128) -> i128` | pulls XLM (native SAC) from contributor |
| `release` | `(id: u64) -> i128` | beneficiary only, goal met → payout |
| `refund` | `(id: u64) -> i128` | anyone, deadline missed → repays every contributor |
| `get_jar` | `(id: u64) -> Jar` | `{ id, creator, beneficiary, goal, raised, deadline, status, contributors }` |

The contract deliberately stores no jar name and exposes no `jar_count`:
the frontend probes `get_jar(1…)` until `JarNotFound` and keeps names for
jars created in that browser in localStorage (jars from elsewhere display
as “Jar #id”).

## Project layout

```
stellar-full-orbit/
├── contracts/          # Soroban (Rust) savings-jar contract + tests
├── web/
│   ├── index.html      # single-page UI (mobile-first)
│   ├── styles.css      # dark, phone-friendly styling, no framework
│   ├── app.js          # wallet (Freighter / demo keypair), Soroban RPC reads+writes, demo mode
│   └── config.js       # contract ID + network endpoints (the only file to edit post-deploy)
├── README.md
└── LICENSE             # MIT
```

## Design choices

- **No build step, no framework.** Judges and users open one HTML file; the
  whole app is ~3 files a community developer can read in an afternoon.
- **Phone-first.** The target user has an Android phone, not a laptop: big tap
  targets, bottom-sheet dialogs, one-tap demo wallet so nobody is blocked by
  installing an extension to try it.
- **Demo mode is a feature, not a mock.** It mirrors the contract's rules
  (goal / deadline / release / refund states) so the UX can be evaluated before
  deployment, and flips to live testnet by changing one config value.
- **Honest states.** Jar status (open / funded / expired / released / refunded) is derived
  from goal + deadline + contract status, never hand-waved.

## Market & roadmap

- **Beachhead:** existing arisan / tabungan bersama groups (RT/RW, offices,
  alumni, driver & merchant communities) who already save together and already
  feel the treasurer problem. The pitch is not "crypto" — it's "the jar nobody
  can quietly borrow from, and everyone can check from their phone."
- **Next:** IDR-anchored stablecoin jars (so goals are in rupiah terms),
  WhatsApp share links per jar, recurring contribution reminders, rotating
  arisan mode (scheduled payouts to members in turn), and a lightweight PWA.
- **Mainnet path:** audit the contract, add per-jar token choice, and partner
  with a local on/off-ramp so contributions can start from e-wallets.

## License

[MIT](LICENSE)
