# OrbitJar — Deployment (Stellar testnet)

Status: **DEPLOYED on Stellar testnet** (2026-12-17).

## Toolchain
- stellar CLI 30.1.0 (91ab0ef30cfe5c01264433970f496d54fac70b7a), linux x86_64
  release tarball from github.com/stellar/stellar-cli v30.1.0, installed to
  `~/workspace/tools/bin/stellar`. No checksum asset is published with the
  release; locally computed sha256 of the tarball:
  `3b63e324c205273d06bced9a629b8b797b39bd160c75badfc261cebf0fcba67b`
- cargo/rustc 1.100.0, target `wasm32v1-none` added via rustup
  (RUSTUP_HOME=~/.rustup, CARGO_HOME=~/workspace/tools/cargohome).
- soroban-sdk 30.0.0.

## Contract
- Source: `contracts/orbit-jar/src/lib.rs`
- Design: goal-based group savings jar. `__constructor(token)` pools the
  native XLM SAC; `create_jar(creator, beneficiary, goal, deadline) -> id`,
  `contribute(id, from, amount)` (SAC transfer into contract),
  `release(id)` to beneficiary once goal met (beneficiary auth),
  `refund(id)` after deadline if goal unmet (anyone triggers, funds return
  to each contributor), `get_jar(id)`, `contribution_of(id, who)`, `token()`.
- Unit tests: **3 passed, 0 failed** (release-when-goal-met,
  refund-after-deadline, validation errors) — `cargo test`, 2026-12-17.
- Wasm: `contracts/orbit-jar/target/wasm32v1-none/release/orbit_jar.wasm`,
  8,214 bytes optimized, hash
  `86309704c5184263013b1cce0fcc46c268f44df544b91b13bb259cc38377c48e`,
  8 exported functions.

## Testnet identity (funded via Friendbot)
- Alias: `orbitjar-deployer` (`~/.config/stellar/identity/orbitjar-deployer.toml`)
- Public key: `GAAVEGMDBDJNZJ5OK5B2USR3CMFHP7MLWYRIIVHLHNNGHAECDQ27SNP5`
- Native XLM SAC (testnet): `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
  (verified via `stellar contract id asset --asset native --network testnet`)

## Live deployment
- Contract ID: `CBS7V5QFSM3RIZRC7VOUXMVB3XEKKU2VQBAWNZPYXUGMZZOVGA7PAFCW`
  https://lab.stellar.org/r/testnet/contract/CBS7V5QFSM3RIZRC7VOUXMVB3XEKKU2VQBAWNZPYXUGMZZOVGA7PAFCW
- Deploy tx: `f77d231fc0dbbe1972f757c2920e3138a46118c4e9407d6f8f2790f73fd11b12`
- create_jar tx (jar #1, goal 100 XLM, deadline 2027-01-31): `949a43eb5730edd15e03224026f1cf34b0a26f381b639339a2a237f425d2f1f2`
- contribute tx (25 XLM into jar #1): `c1322152e9e3775202113824f991f113ed53a1ff1af18cf8674fc127b0878461`
