// OrbitJar — runtime configuration.
//
// After deploying the Soroban contract (see ../contracts/), paste its
// contract ID below. While the placeholder is in place the app runs in
// DEMO MODE: jars live in localStorage so the full create -> contribute ->
// goal-reached flow can be tried with zero setup. As soon as a real
// contract ID is set, every read/write goes to Soroban RPC on testnet.
//
// Contract interface (contracts/orbit-jar; amounts i128 stroops, 1 XLM = 10^7):
//   create_jar(creator: Address, beneficiary: Address, goal: i128, deadline: u64) -> u64
//   contribute(id: u64, from: Address, amount: i128) -> i128 (new raised total)
//   release(id: u64) -> i128   // beneficiary only, once the goal is met
//   refund(id: u64) -> i128    // anyone, after a missed deadline; repays everyone
//   get_jar(id: u64) -> Jar { id, creator, beneficiary, goal, raised, deadline,
//                             status: Open|Released|Refunded, contributors: Vec<Address> }
// No jar_count on-chain: the UI probes get_jar(1..) until JarNotFound, and jar
// names (not stored on-chain) are kept in localStorage by the creating browser.
window.ORBITJAR_CONFIG = {
  // TODO: replace with the deployed testnet contract ID, e.g. "CABC...XYZ"
  contractId: "CBS7V5QFSM3RIZRC7VOUXMVB3XEKKU2VQBAWNZPYXUGMZZOVGA7PAFCW",

  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorerTxUrl: "https://stellar.expert/explorer/testnet/tx/",
  explorerAccountUrl: "https://stellar.expert/explorer/testnet/account/",
};
