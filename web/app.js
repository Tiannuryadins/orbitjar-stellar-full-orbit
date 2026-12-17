// OrbitJar frontend — vanilla JS + @stellar/stellar-sdk (CDN, ES module).
//
// Two modes, switched by web/config.js:
//   * contractId set   -> jars are read/written on Stellar testnet via Soroban RPC.
//   * contractId unset -> DEMO MODE: identical UX against localStorage, so the
//                         product can be tried end-to-end with zero setup.
// Wallets: Freighter extension, or a one-tap demo testnet keypair generated
// in-browser and funded by Friendbot (testnet only — never send real funds).

const CFG = window.ORBITJAR_CONFIG;
const ON_CHAIN = CFG.contractId && !CFG.contractId.startsWith("REPLACE_");
const STROOPS_PER_XLM = 10_000_000n;
const SDK_URL = "https://cdn.jsdelivr.net/npm/@stellar/stellar-sdk@13.1.0/+esm";
const FREIGHTER_URL = "https://cdn.jsdelivr.net/npm/@stellar/freighter-api@4/+esm";

const $ = (id) => document.getElementById(id);
const els = {
  banner: $("modeBanner"), walletBtn: $("walletBtn"), walletPanel: $("walletPanel"),
  walletAddress: $("walletAddress"), walletMeta: $("walletMeta"),
  fundBtn: $("fundBtn"), disconnectBtn: $("disconnectBtn"),
  jarGrid: $("jarGrid"), jarsStatus: $("jarsStatus"), refreshBtn: $("refreshBtn"),
  createForm: $("createForm"), contractLine: $("contractLine"),
  contributeOverlay: $("contributeOverlay"), contributeForm: $("contributeForm"),
  contributeTitle: $("contributeTitle"), contributeJarMeta: $("contributeJarMeta"),
  contributeAmount: $("contributeAmount"),
  walletOverlay: $("walletOverlay"), toast: $("toast"),
};

let sdk = null;               // @stellar/stellar-sdk module, loaded lazily
let wallet = null;            // { type: "freighter" | "demo", address, secret? }
let jars = [];                // normalized jar objects (see normalizeJar)
let contributeTarget = null;  // jar being contributed to

// ---------------------------------------------------------------- utilities
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortAddr = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a || "—");
const fmtXlm = (xlm) => Number(xlm).toLocaleString("en-US", { maximumFractionDigits: 2 });
const toStroops = (xlm) => BigInt(Math.round(Number(xlm) * 1e7));
const fromStroops = (s) => Number(BigInt(s)) / 1e7;

function toast(html, isError = false, ms = 7000) {
  els.toast.innerHTML = html;
  els.toast.className = `toast${isError ? " toast-error" : ""}`;
  els.toast.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { els.toast.hidden = true; }, ms);
}
const fail = (err) => {
  console.error(err);
  toast(esc(err?.message || String(err)), true, 9000);
};

async function loadSdk() {
  if (!sdk) {
    const mod = await import(SDK_URL);
    // jsDelivr's +esm bundle of the SDK exposes the API on default/StellarSdk,
    // not as named exports.
    sdk = mod.default?.rpc ? mod.default : (mod.StellarSdk ?? mod);
  }
  return sdk;
}

async function loadFreighter() {
  const mod = await import(FREIGHTER_URL);
  // Same +esm quirk: the API sits on default / freighterApi, not named exports.
  return [mod.default, mod.freighterApi, mod.default?.freighterApi, mod]
    .find((c) => typeof c?.isConnected === "function") ?? mod;
}

// ---------------------------------------------------------------- jar model
// Normalized jar: { id, name, creator, goalXlm, raisedXlm, deadline (unix s),
//                   contributors, status: open|funded|expired|claimed }
function deriveStatus(jar) {
  if (jar.status === "released" || jar.status === "refunded") return jar.status;
  if (jar.raisedXlm >= jar.goalXlm) return "funded";
  if (jar.deadline * 1000 < Date.now()) return "expired";
  return "open";
}

function daysLeft(deadline) {
  const ms = deadline * 1000 - Date.now();
  if (ms <= 0) return "deadline passed";
  const d = Math.ceil(ms / 86_400_000);
  return d === 1 ? "1 day left" : `${d} days left`;
}

// ------------------------------------------------------------- demo storage
const DEMO_JARS_KEY = "orbitjar.demoJars.v1";
const DEMO_SECRET_KEY = "orbitjar.demoSecret.v1";

function seedDemoJars() {
  const now = Math.floor(Date.now() / 1000);
  const day = 86_400;
  return [
    { id: 1, name: "Arisan RT 04 — Tenda & Sound System", creator: "Bu RT (demo)", beneficiary: "Bu RT (demo)", goalXlm: 500, raisedXlm: 340, deadline: now + 21 * day, contributors: 17 },
    { id: 2, name: "Tabungan Qurban Keluarga 1448H", creator: "Keluarga H. Ahmad (demo)", beneficiary: "Keluarga H. Ahmad (demo)", goalXlm: 1200, raisedXlm: 975, deadline: now + 45 * day, contributors: 9 },
    { id: 3, name: "Mudik Lebaran Bareng — Sewa Bus Depok–Solo", creator: "Komunitas Driver (demo)", beneficiary: "Komunitas Driver (demo)", goalXlm: 800, raisedXlm: 800, deadline: now + 12 * day, contributors: 24 },
    { id: 4, name: "Laptop Bersama untuk Kelas Coding Anak", creator: "Karang Taruna (demo)", beneficiary: "Karang Taruna (demo)", goalXlm: 650, raisedXlm: 128.5, deadline: now + 30 * day, contributors: 31 },
  ].map((j) => ({ ...j, status: deriveStatus(j) }));
}

function loadDemoJars() {
  try {
    const raw = localStorage.getItem(DEMO_JARS_KEY);
    if (raw) return JSON.parse(raw).map((j) => ({ ...j, status: deriveStatus(j) }));
  } catch { /* corrupted storage -> reseed */ }
  const seeded = seedDemoJars();
  saveDemoJars(seeded);
  return seeded;
}
function saveDemoJars(list) {
  localStorage.setItem(DEMO_JARS_KEY, JSON.stringify(list));
}

// The contract stores no jar name, so names for jars created in this browser
// are kept locally (keyed by contract + id). Jars created elsewhere show as
// "Jar #<id>".
const JAR_NAMES_KEY = "orbitjar.jarNames.v1";
function jarName(id) {
  try { return JSON.parse(localStorage.getItem(JAR_NAMES_KEY) || "{}")[`${CFG.contractId}:${id}`]; }
  catch { return undefined; }
}
function saveJarName(id, name) {
  try {
    const map = JSON.parse(localStorage.getItem(JAR_NAMES_KEY) || "{}");
    map[`${CFG.contractId}:${id}`] = name;
    localStorage.setItem(JAR_NAMES_KEY, JSON.stringify(map));
  } catch { /* storage unavailable: name just won't persist */ }
}

// ------------------------------------------------------------ Soroban reads
function rpcServer() {
  return new sdk.rpc.Server(CFG.rpcUrl, { allowHttp: CFG.rpcUrl.startsWith("http://") });
}

async function simulateRead(fn, args = []) {
  // Read-only simulation: any source account works, no signature needed.
  const source = new sdk.Account(sdk.Keypair.random().publicKey(), "0");
  const contract = new sdk.Contract(CFG.contractId);
  const tx = new sdk.TransactionBuilder(source, {
    fee: sdk.BASE_FEE, networkPassphrase: CFG.networkPassphrase,
  }).addOperation(contract.call(fn, ...args)).setTimeout(60).build();
  const sim = await rpcServer().simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);
  return sdk.scValToNative(sim.result.retval);
}

function normalizeOnChainJar(id, raw) {
  // JarStatus enum: Open=0, Released=1, Refunded=2 (may arrive as number or tag).
  const rawStatus = Array.isArray(raw.status) ? raw.status[0] : raw.status;
  const status = rawStatus === 1 || rawStatus === "Released" ? "released"
    : rawStatus === 2 || rawStatus === "Refunded" ? "refunded" : "open";
  const jar = {
    id,
    name: jarName(id) || `Jar #${id}`,
    creator: String(raw.creator ?? ""),
    beneficiary: String(raw.beneficiary ?? ""),
    goalXlm: fromStroops(raw.goal ?? 0n),
    raisedXlm: fromStroops(raw.raised ?? 0n),
    deadline: Number(raw.deadline ?? 0n),
    contributors: Array.isArray(raw.contributors) ? raw.contributors.length : 0,
    status,
  };
  jar.status = deriveStatus(jar);
  return jar;
}

async function loadOnChainJars() {
  await loadSdk();
  // The contract has no jar_count: ids start at 1 and increment, so probe
  // get_jar until it errors with JarNotFound.
  const loaded = [];
  for (let id = 1; id <= 100; id++) {
    try {
      const raw = await simulateRead("get_jar", [sdk.nativeToScVal(id, { type: "u64" })]);
      loaded.push(normalizeOnChainJar(id, raw));
    } catch { break; }
  }
  return loaded.reverse(); // newest first
}

// ----------------------------------------------------------- Soroban writes
async function invokeContract(fn, args) {
  if (!wallet) throw new Error("Connect a wallet first.");
  await loadSdk();
  const server = rpcServer();
  const account = await server.getAccount(wallet.address);
  const contract = new sdk.Contract(CFG.contractId);
  const tx = new sdk.TransactionBuilder(account, {
    fee: sdk.BASE_FEE, networkPassphrase: CFG.networkPassphrase,
  }).addOperation(contract.call(fn, ...args)).setTimeout(120).build();

  const sim = await server.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) throw new Error(`Simulation failed: ${sim.error}`);
  const prepared = sdk.rpc.assembleTransaction(tx, sim).build();

  let signed;
  if (wallet.type === "demo") {
    prepared.sign(sdk.Keypair.fromSecret(wallet.secret));
    signed = prepared;
  } else {
    const freighter = await loadFreighter();
    const res = await freighter.signTransaction(prepared.toXDR(), {
      networkPassphrase: CFG.networkPassphrase, address: wallet.address,
    });
    const xdr = typeof res === "string" ? res : res.signedTxXdr;
    if (!xdr) throw new Error(res?.error || "Freighter did not return a signed transaction.");
    signed = sdk.TransactionBuilder.fromXDR(xdr, CFG.networkPassphrase);
  }

  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error(`Transaction rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
  for (let i = 0; i < 30; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === "SUCCESS") {
      return {
        hash: sent.hash,
        returnValue: got.returnValue ? sdk.scValToNative(got.returnValue) : undefined,
      };
    }
    if (got.status === "FAILED") throw new Error(`Transaction failed on-chain (${sent.hash}).`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for confirmation (${sent.hash}).`);
}

const addrArg = (a) => sdk.nativeToScVal(a, { type: "address" });
const i128Arg = (xlm) => sdk.nativeToScVal(toStroops(xlm), { type: "i128" });
const u64Arg = (n) => sdk.nativeToScVal(BigInt(n), { type: "u64" });

// ------------------------------------------------------------------ wallets
async function connectFreighter() {
  let freighter;
  try {
    freighter = await import(FREIGHTER_URL);
  } catch {
    throw new Error("Could not load the Freighter API. Check your connection, or use the demo wallet.");
  }
  const connected = await freighter.isConnected().catch(() => ({ isConnected: false }));
  if (!(connected?.isConnected ?? connected)) {
    throw new Error("Freighter extension not detected. Install it from freighter.app, or use the demo wallet.");
  }
  const access = await freighter.requestAccess();
  const address = typeof access === "string" ? access : access.address;
  if (!address) throw new Error(access?.error || "Freighter access was declined.");
  wallet = { type: "freighter", address };
}

async function connectDemoWallet() {
  await loadSdk();
  let secret = localStorage.getItem(DEMO_SECRET_KEY);
  if (!secret) {
    secret = sdk.Keypair.random().secret();
    localStorage.setItem(DEMO_SECRET_KEY, secret);
  }
  wallet = { type: "demo", address: sdk.Keypair.fromSecret(secret).publicKey(), secret };
  await fundWithFriendbot(wallet.address).catch(() => {}); // already funded is fine
}

async function fundWithFriendbot(address) {
  const res = await fetch(`${CFG.friendbotUrl}?addr=${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error("Friendbot could not fund this account (it may already be funded).");
}

async function fetchBalance(address) {
  const res = await fetch(`${CFG.horizonUrl}/accounts/${address}`);
  if (!res.ok) return null;
  const data = await res.json();
  const native = (data.balances || []).find((b) => b.asset_type === "native");
  return native ? Number(native.balance) : 0;
}

async function renderWallet() {
  if (!wallet) {
    els.walletBtn.textContent = "Connect wallet";
    els.walletPanel.hidden = true;
    return;
  }
  els.walletBtn.textContent = shortAddr(wallet.address);
  els.walletPanel.hidden = false;
  els.walletAddress.innerHTML =
    `<a href="${CFG.explorerAccountUrl}${wallet.address}" target="_blank" rel="noopener">${esc(wallet.address)}</a>`;
  els.walletMeta.textContent =
    `${wallet.type === "demo" ? "Demo testnet wallet (browser-generated)" : "Freighter"} · loading balance…`;
  const balance = await fetchBalance(wallet.address).catch(() => null);
  els.walletMeta.textContent =
    `${wallet.type === "demo" ? "Demo testnet wallet (browser-generated)" : "Freighter"}` +
    (balance === null ? " · balance unavailable" : ` · ${fmtXlm(balance)} XLM (testnet)`);
}

// ---------------------------------------------------------------- rendering
function jarCard(jar) {
  const pct = jar.goalXlm > 0 ? Math.min(100, (jar.raisedXlm / jar.goalXlm) * 100) : 0;
  const isBeneficiary = wallet && wallet.address === jar.beneficiary;
  const canContribute = jar.status === "open";
  const actions = [];
  if (canContribute) {
    actions.push(`<button class="btn btn-primary" data-action="contribute" data-id="${jar.id}">Contribute</button>`);
  }
  if (jar.status === "funded" && isBeneficiary) {
    actions.push(`<button class="btn btn-primary" data-action="release" data-id="${jar.id}">Release jar to beneficiary</button>`);
  }
  if (jar.status === "expired") {
    // Anyone may trigger it; the contract refunds every contributor in full.
    actions.push(`<button class="btn btn-ghost" data-action="refund" data-id="${jar.id}">Refund all contributors</button>`);
  }
  if (!actions.length) {
    const label = jar.status === "funded" ? "Goal reached 🎉 — beneficiary can release"
      : jar.status === "released" ? "Released to beneficiary"
      : jar.status === "refunded" ? "Refunded to contributors" : "Closed";
    actions.push(`<button class="btn btn-ghost" disabled>${label}</button>`);
  }
  return `
  <article class="card jar-card">
    <div class="jar-top">
      <h3 class="jar-name">${esc(jar.name)}</h3>
      <span class="jar-status status-${jar.status}">${jar.status}</span>
    </div>
    <div class="progress" role="progressbar" aria-valuenow="${pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"
         aria-label="${pct.toFixed(0)} percent of goal raised">
      <div style="width:${pct.toFixed(1)}%"></div>
    </div>
    <div class="jar-amounts">
      <span class="jar-raised">${fmtXlm(jar.raisedXlm)} <small>XLM raised</small></span>
      <span class="jar-goal">${pct.toFixed(0)}% of ${fmtXlm(jar.goalXlm)} XLM</span>
    </div>
    <ul class="jar-meta">
      <li>👥 ${jar.contributors} contributor${jar.contributors === 1 ? "" : "s"}</li>
      <li>⏳ ${daysLeft(jar.deadline)}</li>
      <li>🧑 beneficiary ${esc(shortAddr(jar.beneficiary || jar.creator))}</li>
    </ul>
    <div class="jar-actions">${actions.join("")}</div>
  </article>`;
}

function renderJars() {
  els.jarGrid.innerHTML = jars.map(jarCard).join("");
  els.jarsStatus.textContent = jars.length
    ? `${jars.length} jar${jars.length === 1 ? "" : "s"} · ${ON_CHAIN ? "live from Soroban testnet" : "demo data (local)"}`
    : "No jars yet — start the first one below.";
}

async function refreshJars() {
  els.jarsStatus.textContent = "Loading jars…";
  try {
    jars = ON_CHAIN ? await loadOnChainJars() : loadDemoJars();
  } catch (err) {
    jars = [];
    els.jarsStatus.textContent = "Could not load jars from testnet. Check the contract ID in web/config.js.";
    fail(err);
    return;
  }
  renderJars();
}

// ------------------------------------------------------------------- actions
function requireWallet() {
  if (wallet) return true;
  els.walletOverlay.hidden = false;
  toast("Connect a wallet first — Freighter, or the one-tap demo wallet.");
  return false;
}

async function withBusy(btn, label, fn) {
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try { return await fn(); }
  finally { btn.disabled = false; btn.textContent = original; }
}

function txToast(message, hash) {
  toast(hash
    ? `${esc(message)} <a href="${CFG.explorerTxUrl}${hash}" target="_blank" rel="noopener">View transaction ↗</a>`
    : esc(message));
}

async function createJar({ name, goalXlm, deadline, beneficiary }) {
  if (ON_CHAIN) {
    const { hash, returnValue } = await invokeContract("create_jar", [
      addrArg(wallet.address),
      addrArg(beneficiary),
      i128Arg(goalXlm),
      u64Arg(deadline),
    ]);
    if (returnValue !== undefined) saveJarName(Number(returnValue), name);
    txToast("Jar created on testnet.", hash);
  } else {
    jars.unshift({
      id: Math.max(0, ...jars.map((j) => j.id)) + 1,
      name, creator: wallet.address, beneficiary, goalXlm, raisedXlm: 0,
      deadline, contributors: 0, status: "open",
    });
    saveDemoJars(jars);
    txToast("Jar created (demo mode). Share it with your arisan group!");
  }
  await refreshJars();
}

async function contribute(jar, amountXlm) {
  if (ON_CHAIN) {
    const { hash } = await invokeContract("contribute", [
      u64Arg(jar.id), addrArg(wallet.address), i128Arg(amountXlm),
    ]);
    txToast(`Contributed ${fmtXlm(amountXlm)} XLM to “${jar.name}”.`, hash);
  } else {
    jar.raisedXlm = Math.round((jar.raisedXlm + amountXlm) * 1e7) / 1e7;
    jar.contributors += 1;
    jar.status = deriveStatus(jar);
    saveDemoJars(jars);
    txToast(jar.status === "funded"
      ? `Goal reached for “${jar.name}” 🎉 The beneficiary can now release the jar.`
      : `Contributed ${fmtXlm(amountXlm)} XLM to “${jar.name}” (demo mode).`);
  }
  await refreshJars();
  renderWallet();
}

async function releaseOrRefund(jar, action) {
  // release(id): beneficiary-only (contract enforces auth). refund(id):
  // anyone may trigger after a missed deadline; everyone is repaid in full.
  if (ON_CHAIN) {
    const { hash } = await invokeContract(action, [u64Arg(jar.id)]);
    txToast(action === "release" ? "Jar released to the beneficiary. Selamat!" : "All contributors refunded.", hash);
  } else if (action === "release") {
    jar.status = "released";
    saveDemoJars(jars);
    txToast("Jar released (demo mode). Selamat!");
  } else {
    jar.status = "refunded";
    jar.raisedXlm = 0;
    saveDemoJars(jars);
    txToast("All contributors refunded (demo mode).");
  }
  await refreshJars();
  renderWallet();
}

// -------------------------------------------------------------------- wiring
els.walletBtn.addEventListener("click", () => { els.walletOverlay.hidden = false; });
$("walletClose").addEventListener("click", () => { els.walletOverlay.hidden = true; });
$("contributeClose").addEventListener("click", () => { els.contributeOverlay.hidden = true; });
for (const overlay of [els.walletOverlay, els.contributeOverlay]) {
  overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.hidden = true; });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { els.walletOverlay.hidden = true; els.contributeOverlay.hidden = true; }
});

$("freighterBtn").addEventListener("click", (e) =>
  withBusy(e.currentTarget, "Connecting…", async () => {
    try {
      await connectFreighter();
      els.walletOverlay.hidden = true;
      await renderWallet(); renderJars();
      toast("Freighter connected.");
    } catch (err) { fail(err); }
  }));

$("demoWalletBtn").addEventListener("click", (e) =>
  withBusy(e.currentTarget, "Creating + funding…", async () => {
    try {
      await connectDemoWallet();
      els.walletOverlay.hidden = true;
      await renderWallet(); renderJars();
      toast("Demo wallet ready and funded with testnet XLM.");
    } catch (err) { fail(err); }
  }));

els.disconnectBtn.addEventListener("click", () => {
  wallet = null;
  renderWallet(); renderJars();
  toast("Wallet disconnected. Your demo key stays in this browser for next time.");
});

els.fundBtn.addEventListener("click", (e) =>
  withBusy(e.currentTarget, "Funding…", async () => {
    try {
      await fundWithFriendbot(wallet.address);
      toast("Friendbot sent testnet XLM.");
    } catch (err) { fail(err); }
    renderWallet();
  }));

els.refreshBtn.addEventListener("click", () => refreshJars());

els.createForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!requireWallet()) return;
  const name = $("jarName").value.trim();
  const beneficiary = $("jarBeneficiary").value.trim() || wallet.address;
  if (!/^G[A-Z2-7]{55}$/.test(beneficiary)) return toast("Beneficiary must be a valid Stellar address (G…, 56 characters), or left blank for yourself.", true);
  const goalXlm = Number($("jarGoal").value);
  const deadline = Math.floor(new Date(`${$("jarDeadline").value}T23:59:59`).getTime() / 1000);
  if (!name) return toast("Give your jar a name.", true);
  if (!(goalXlm > 0)) return toast("Goal must be more than 0 XLM.", true);
  if (!deadline || deadline * 1000 <= Date.now()) return toast("Pick a deadline in the future.", true);
  const btn = els.createForm.querySelector("button[type=submit]");
  withBusy(btn, ON_CHAIN ? "Signing + submitting…" : "Creating…", async () => {
    try {
      await createJar({ name, goalXlm, deadline, beneficiary });
      els.createForm.reset();
      document.getElementById("jars").scrollIntoView({ behavior: "smooth" });
    } catch (err) { fail(err); }
  });
});

els.jarGrid.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn || btn.disabled) return;
  const jar = jars.find((j) => j.id === Number(btn.dataset.id));
  if (!jar || !requireWallet()) return;
  if (btn.dataset.action === "contribute") {
    contributeTarget = jar;
    els.contributeTitle.textContent = `Contribute to “${jar.name}”`;
    els.contributeJarMeta.textContent =
      `${fmtXlm(jar.raisedXlm)} of ${fmtXlm(jar.goalXlm)} XLM raised · ${daysLeft(jar.deadline)}`;
    els.contributeOverlay.hidden = false;
    els.contributeAmount.focus();
  } else {
    withBusy(btn, "Working…", async () => {
      try { await releaseOrRefund(jar, btn.dataset.action); }
      catch (err) { fail(err); }
    });
  }
});

document.querySelectorAll(".quick-amounts button").forEach((btn) =>
  btn.addEventListener("click", () => { els.contributeAmount.value = btn.dataset.amount; }));

els.contributeForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const amountXlm = Number(els.contributeAmount.value);
  if (!(amountXlm > 0)) return toast("Enter an amount above 0 XLM.", true);
  const btn = els.contributeForm.querySelector("button[type=submit]");
  withBusy(btn, ON_CHAIN ? "Signing + submitting…" : "Contributing…", async () => {
    try {
      await contribute(contributeTarget, amountXlm);
      els.contributeOverlay.hidden = true;
      els.contributeForm.reset();
    } catch (err) { fail(err); }
  });
});

// ---------------------------------------------------------------------- init
(function init() {
  const deadlineInput = $("jarDeadline");
  const in30Days = new Date(Date.now() + 30 * 86_400_000);
  deadlineInput.min = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  deadlineInput.value = in30Days.toISOString().slice(0, 10);

  if (ON_CHAIN) {
    els.contractLine.innerHTML =
      `Soroban contract: <span class="mono">${esc(CFG.contractId)}</span> · ` +
      `<a href="https://stellar.expert/explorer/testnet/contract/${esc(CFG.contractId)}" target="_blank" rel="noopener">view on explorer ↗</a>`;
  } else {
    els.banner.hidden = false;
    els.banner.innerHTML =
      "<strong>Demo mode.</strong> No contract ID in <span class=\"mono\">web/config.js</span> yet, " +
      "so jars are stored locally in your browser. Deploy the contract, paste its ID, " +
      "and this same UI runs fully on Stellar testnet.";
    els.contractLine.textContent = "Contract not deployed yet — see README for the deploy + config steps.";
  }
  refreshJars();
})();
