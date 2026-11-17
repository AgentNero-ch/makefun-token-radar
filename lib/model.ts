// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// The board ranks pre-token protocols: records that carry no token (no gecko_id, no symbol, no market
// cap) and are not a wrapped, staked or bridged product of a token that already trades. Protocols whose
// record carries a token are set aside in a separate list with their market cap, never mixed into the
// ranking. The snapshot's watchlist is a floor for coverage, never a ceiling: every watchlist slug is on
// the board, and the radar adds the smaller pre-token protocols the floor left out.
//
// Implied value follows only from the snapshot's own figures. No protocol name is special-cased:
//
//   base       = tvl_usd
//   category   = CATEGORY_MULTIPLES[category] (0.15x to 1.20x, 0.35x when unknown)
//   growth     = 1 + clamp(change_7d, -30, 60) / 100 x 1.5        (0.55x to 1.90x)
//   age        = 1 + 0.35 x log10(1 + age_days / 365), capped at 1.50x
//   raw        = base x category x growth x age
//   cap        = base x 1.35      (a launch cannot be worth more than 1.35x the TVL it custodies)
//   implied    = clamp(round(min(raw, cap)), 1, 100_000_000_000_000)
//
// Ties break on TVL, then on slug, so the board is identical between runs.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  /** One category multiplier per category, keyed exactly as DefiLlama writes it. */
  category_multiple: Record<string, number>;
  /** The multiplier a category outside the table takes. */
  default_category_multiple: number;
  /** change_7d is clamped to this band before it becomes a multiplier. */
  growth_floor: number;
  growth_cap: number;
  /** How much of the clamped growth reaches the multiplier: 1.5 turns +60% into 1.90x. */
  growth_weight: number;
  /** The age curve: 1 + age_weight x log10(1 + years), never above age_cap. */
  age_weight: number;
  age_cap: number;
  age_reference_days: number;
  /** The age an unlisted protocol is scored with. */
  unknown_age_days: number;
  /** The sanity cap: implied value never exceeds cap_multiple x TVL. */
  cap_multiple: number;
  /** The hard ceiling and the floor the gate names. */
  ceiling_usd: number;
  minimum_usd: number;
}

/**
 * The category multipliers. A chain's token is the largest claim a record supports and a curator's fee
 * stream the thinnest: the table is the model's one qualitative judgement, and the page publishes it.
 */
export const CATEGORY_MULTIPLES: Record<string, number> = {
  Chain: 1.2,
  'Prediction Market': 0.75,
  Derivatives: 0.7,
  Restaking: 0.65,
  Dexs: 0.6,
  Synthetics: 0.6,
  RWA: 0.55,
  Options: 0.55,
  Lending: 0.5,
  Launchpad: 0.5,
  Payments: 0.5,
  'Liquidity Manager': 0.5,
  CDP: 0.45,
  'Collateral Markets': 0.45,
  Yield: 0.35,
  'Basis Trading': 0.35,
  'Yield Aggregator': 0.3,
  'Onchain Capital Allocator': 0.3,
  Insurance: 0.3,
  Bridge: 0.3,
  Farm: 0.3,
  'Risk Curators': 0.25,
  'Canonical Bridge': 0.25,
  'Liquid Staking': 0.2,
  'Staking Pool': 0.2,
  CEX: 0.15,
};

export const MODEL: ModelConstants = {
  category_multiple: CATEGORY_MULTIPLES,
  default_category_multiple: 0.35,
  growth_floor: -30,
  growth_cap: 60,
  growth_weight: 1.5,
  age_weight: 0.35,
  age_cap: 1.5,
  age_reference_days: 365,
  unknown_age_days: 365,
  cap_multiple: 1.35,
  ceiling_usd: 100_000_000_000_000,
  minimum_usd: 1,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** Categories that are a product of another protocol's token, not a launch of their own. */
const PRODUCT_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** A name ending in a release marker is a pool of another protocol (the watchlist's own rule). */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A wrapped, staked or staking product carries another token inside it (the watchlist's own rule). */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;
/** An exchange's own product is not a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  model: {
    base_usd: number;
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    age_multiplier: number;
    raw_multiple: number;
    capped: boolean;
    implied_multiple: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one row: the same numbers plus the plan and a one-line hint. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  category_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  age_multiplier: number;
  capped: boolean;
  hint: string;
  farm: string[];
}

/** A live-token protocol: its token already trades, so the board shows a fact, not a model. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard renders: the board, the live set and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  protocol_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  set_aside_size: number;
  top_implied_usd: number;
  median_age_days: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const bySlugOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The category multiplier a record takes, from the published table. */
export function categoryMultiple(category: string | null, model: ModelConstants): number {
  if (category === null) return model.default_category_multiple;
  const exact = model.category_multiple[category];
  if (typeof exact === 'number') return exact;
  const lower = category.toLowerCase();
  for (const key of Object.keys(model.category_multiple)) {
    if (key.toLowerCase() === lower) return model.category_multiple[key]!;
  }
  return model.default_category_multiple;
}

/** One protocol's full arithmetic: every factor the page prints, and the value it ends at. */
export interface ImpliedOutcome {
  implied: number;
  category: number;
  growthPct: number;
  growth: number;
  age: number;
  rawMultiple: number;
  capped: boolean;
  impliedMultiple: number;
  ageDays: number | null;
}

/** The multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): ImpliedOutcome {
  const age = ageDays(asOf, protocol.listed_at);
  const category = categoryMultiple(protocol.category, model);

  const growthPct = clamp(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const growth = 1 + (growthPct / 100) * model.growth_weight;

  const ageForModel = age ?? model.unknown_age_days;
  const years = Math.max(0, ageForModel) / model.age_reference_days;
  const ageMultiplier = Math.min(model.age_cap, 1 + model.age_weight * Math.log10(1 + years));

  const base = Math.max(0, protocol.tvl_usd);
  const raw = base * category * growth * ageMultiplier;
  const cap = base * model.cap_multiple;
  const capped = raw > cap;
  const rounded = Math.round(Math.min(raw, cap));
  const implied = Math.round(clamp(rounded, model.minimum_usd, model.ceiling_usd));

  return {
    implied,
    category,
    growthPct,
    growth,
    age: ageMultiplier,
    rawMultiple: category * growth * ageMultiplier,
    capped,
    impliedMultiple: base > 0 ? implied / base : 0,
    ageDays: age,
  };
}

/** Whether a protocol records no token at all: the board's subject. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is a launch candidate the board may rank: pre-token, not a product of another
 * token (exchange, bridge, liquid staking), not a versioned pool, with a TVL the model can score.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return Number.isFinite(p.tvl_usd) && p.tvl_usd > 0;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  // The watchlist is the floor: every slug, whether or not the product filter would keep it.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other pre-token launch candidate in the snapshot, floor or no floor.
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (!isRankable(p)) continue;
    chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => ({ p, out: impliedValue(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.out.implied - a.out.implied || b.p.tvl_usd - a.p.tvl_usd || bySlugOrder(a.p.slug, b.p.slug));

  return scored.map((s, i) => {
    const p = s.p;
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: s.out.ageDays,
      on_watchlist: watch.has(p.slug),
      implied_value_usd: s.out.implied,
      model: {
        base_usd: Math.round(p.tvl_usd),
        category_multiple: s.out.category,
        growth_pct: round4(s.out.growthPct),
        growth_multiplier: round4(s.out.growth),
        age_multiplier: round4(s.out.age),
        raw_multiple: round4(s.out.rawMultiple),
        capped: s.out.capped,
        implied_multiple: round4(s.out.impliedMultiple),
        age_days: s.out.ageDays,
      },
      farm_steps: farmSteps(p, s.out.ageDays).map(stepText),
    };
  });
}

/** A step as one string: its action, then its cost and time, inside the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Costs ${step.cost}; takes ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: { chains: string[] }): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The second chain, when a protocol runs on more than one. */
function otherChain(p: { chains: string[] }): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 1000;
  if (tvlUsd >= 1_000_000_000) return 500;
  if (tvlUsd >= 250_000_000) return 300;
  if (tvlUsd >= 50_000_000) return 150;
  if (tvlUsd >= 10_000_000) return 75;
  return 40;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 120) return 90;
  if (age < 365) return 60;
  return 30;
}

/** The farm-action family a category belongs to. */
type Family =
  | 'lending'
  | 'dex'
  | 'yield'
  | 'restaking'
  | 'rwa'
  | 'perps'
  | 'chain'
  | 'curator'
  | 'bridge'
  | 'payments'
  | 'insurance'
  | 'launchpad'
  | 'other';

function familyOf(category: string | null): Family {
  const c = (category ?? '').toLowerCase();
  if (c === 'chain') return 'chain';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lending';
  if (c.includes('dex') || c.includes('liquidity manager') || c.includes('leveraged farm') || c === 'farm') return 'dex';
  if (c.includes('restak') || c.includes('staking') || c.includes('anchor btc') || c.includes('decentralized btc')) return 'restaking';
  if (c.includes('rwa') || c.includes('cefi') || c.includes('stable') || c.includes('reserve currency')) return 'rwa';
  if (c.includes('derivative') || c.includes('synthetic') || c.includes('option') || c.includes('prediction')) return 'perps';
  if (c.includes('curator') || c.includes('allocator') || c.includes('governance') || c.includes('token locker')) return 'curator';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('payment')) return 'payments';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('launchpad')) return 'launchpad';
  if (c.includes('yield') || c.includes('basis') || c.includes('index')) return 'yield';
  return 'other';
}

/** The one-line hint the board shows: the action family, the chain, the capital and the hold. */
function hintFor(p: { category: string | null; chains: string[] }, capital: number, hold: number): string {
  const verb: Record<Family, string> = {
    lending: 'Supply USDC, borrow once',
    dex: 'Add liquidity, swap weekly',
    yield: 'Deposit, claim weekly',
    restaking: 'Stake, delegate to two',
    rwa: 'Mint the yield asset, hold it',
    perps: 'Perps: three round trips',
    chain: 'Bridge in, use three apps',
    curator: 'Deposit into the vault',
    bridge: 'Bridge both ways once',
    payments: 'Send five payments',
    insurance: 'Buy cover, keep the policy',
    launchpad: 'Complete one mint round',
    other: 'Deposit and stay active',
  };
  return `${verb[familyOf(p.category)]} · ${chainOf(p)} · $${capital} · ${hold}d`;
}

/**
 * A protocol's farm plan: concrete steps with the chain, the capital, the cost and the time, derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const second = otherChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = capital >= 500 ? 8 : capital >= 150 ? 6 : 4;
  const name = p.name;
  const fam = familyOf(p.category);

  const setup: FarmStep = {
    text: `Fund a wallet used only for this position with at least $${capital} of USDC plus $20 of gas money, and get the funds onto ${chain} before anything else.`,
    cost: 'about $3 to $6 for the first bridge or withdrawal',
    time: '15 minutes',
  };

  const body: FarmStep[] = [];

  if (fam === 'lending') {
    body.push({
      text: `Open ${name} on ${chain} and supply $${capital} of USDC to its main market: a deposit is the position every lending snapshot counts first.`,
      cost: `$${gas} of gas and the $${capital} deposit`,
      time: '15 minutes',
    });
    body.push({
      text: `Borrow about 40% of the deposit in ETH or ${chain}'s native asset, hold it three days, then repay in full, so the wallet counts as an active borrower and not only a supplier.`,
      cost: 'about $8 more gas for the borrow and the repay',
      time: '3 days',
    });
    body.push({
      text: `Touch the market once a week for ${hold} days (a small borrow, a repay, a claim) so the wallet appears in every weekly snapshot, not only the first.`,
      cost: 'about $2 of gas a week',
      time: `${hold} days, 5 minutes a week`,
    });
  } else if (fam === 'dex') {
    body.push({
      text: `Approve and add $${capital} of liquidity to ${name}'s deepest pool on ${chain}, half in the chain's native asset and half in USDC, so one deposit counts on two sides.`,
      cost: `$${gas} of gas and the $${capital} position`,
      time: '20 minutes',
    });
    body.push({
      text: `Swap $25 between two majors on ${name} twice in the first week: trading volume and separate active days are what most DEX point programs count.`,
      cost: 'about $1.50 of gas per swap',
      time: '10 minutes a swap',
    });
    body.push({
      text: `Keep the liquidity for ${hold} days and claim trading fees once a week instead of compounding, so each claim is its own on-chain action.`,
      cost: 'under $1 per claim',
      time: `${hold} days, 10 minutes a week`,
    });
  } else if (fam === 'yield') {
    body.push({
      text: `Deposit $${capital} of USDC into ${name}'s main vault on ${chain} and keep the vault shares in the wallet rather than moving them on.`,
      cost: `$${gas} of gas and the $${capital} deposit`,
      time: '15 minutes',
    });
    body.push({
      text: `Add one more action in the first week: move $50 of the same deposit through a second ${name} vault or strategy so the wallet is not a single-transaction depositor.`,
      cost: 'about $4 of gas',
      time: '10 minutes',
    });
    body.push({
      text: `Hold for ${hold} days and claim rewards weekly rather than letting them auto-compound, so every claim leaves a trace the snapshot can see.`,
      cost: 'about $1.50 per claim',
      time: `${hold} days, 10 minutes a week`,
    });
  } else if (fam === 'restaking') {
    body.push({
      text: `Get at least $${capital} of ${chain}'s staking asset onto ${chain}: the asset is what a restaking snapshot counts, not the dollar amount.`,
      cost: `$${gas} of gas and any bridge fee`,
      time: '20 minutes',
    });
    body.push({
      text: `Deposit it into ${name} and delegate to at least two operators or validators instead of one, so the position appears in more than one operator's set.`,
      cost: 'about $5 of gas per delegation',
      time: '20 minutes',
    });
    body.push({
      text: `Keep the receipt token in the wallet, not on an exchange, for ${hold} days: most restaking rounds are read at epoch boundaries and a receipt sitting in a CEX balance is invisible.`,
      cost: 'nothing beyond the position',
      time: `${hold} days`,
    });
    body.push({
      text: `Plan the exit early: an unstake from ${name} takes days to clear, so queue the withdrawal at least a week before you need the funds.`,
      cost: 'no fee, but a delay of several days',
      time: 'about 10 minutes to queue',
    });
  } else if (fam === 'rwa') {
    body.push({
      text: `Finish ${name}'s KYC or allowlist step first if it has one, with the wallet that will hold the position, and keep the approval email.`,
      cost: 'free, but it can take a day to clear',
      time: '20 minutes plus review',
    });
    body.push({
      text: `Mint or deposit $${capital} of USDC for ${name}'s yield asset on ${chain}, then redeem a $10 slice and mint again, so the wallet shows both directions of use.`,
      cost: `$${gas} of gas and the $${capital} deposit`,
      time: '30 minutes',
    });
    body.push({
      text: `Hold the receipt for ${hold} days: RWA programs usually measure TVL-days, and a position that stays put is the whole score.`,
      cost: 'nothing beyond the position',
      time: `${hold} days`,
    });
  } else if (fam === 'perps') {
    body.push({
      text: `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small position at no more than 2x, then close it the same day to test the flow.`,
      cost: 'about $3 of gas and $1 of trading fees',
      time: '15 minutes',
    });
    body.push({
      text: `Trade three to five round trips over the next two weeks at $50 to $100 of notional each: volume and open interest both count, and one trade rarely clears a threshold.`,
      cost: 'about $2 to $4 in fees per round trip',
      time: '10 minutes a trade',
    });
    body.push({
      text: `Keep $${capital} of margin on the account for ${hold} days so the position is live in more than one snapshot, and never leave more margin than you would lose without complaint.`,
      cost: 'the margin stays at risk',
      time: `${hold} days`,
    });
  } else if (fam === 'chain') {
    body.push({
      text: `Bridge $${capital} to ${chain} through the chain's own canonical bridge and leave it there: TVL and active addresses are the two figures a chain's launch counts.`,
      cost: '$3 to $6 of gas, plus any bridge fee',
      time: '20 minutes',
    });
    body.push({
      text: `Do eight to ten transactions across at least three apps on ${chain} over two weeks (a swap, a lend, a mint, a vote), so the wallet is not a one-transaction tourist.`,
      cost: 'about $1 to $2 of gas each',
      time: '2 weeks, 15 minutes a session',
    });
    body.push({
      text: `Keep $${capital} on ${chain} for ${hold} days and use it weekly; a balance that stays is what a chain snapshot sees, a balance that leaves is not.`,
      cost: 'nothing beyond the position',
      time: `${hold} days`,
    });
  } else if (fam === 'curator') {
    body.push({
      text: `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain}: curators and allocators count deposits into their own vaults, not into the venue underneath.`,
      cost: `$${gas} of gas and the $${capital} deposit`,
      time: '15 minutes',
    });
    body.push({
      text: `Split the same $${capital} across two of ${name}'s vaults or two venues it curates, so the wallet appears in more than one allocation when the season is read.`,
      cost: 'about $3 more gas',
      time: '10 minutes',
    });
    body.push({
      text: `Hold for ${hold} days and vote in ${name}'s governance forum or on-chain proposal if it has one: a voter is a smaller, better-counted cohort than a depositor.`,
      cost: 'free to vote, about $2 if it is on-chain',
      time: `${hold} days, 10 minutes a month`,
    });
  } else if (fam === 'bridge') {
    body.push({
      text: `Bridge $${capital} of USDC from Ethereum to ${chain} through ${name}, then bridge $50 of it back a week later, so both directions of the route are recorded.`,
      cost: 'about $6 of gas over both transfers',
      time: '20 minutes plus the week',
    });
    body.push({
      text: `Use the bridged funds in at least two apps on ${chain} before moving them again, so the address is a user of the destination chain and not only a passer-through.`,
      cost: 'about $4 of gas',
      time: '30 minutes',
    });
    body.push({
      text: `Repeat one small transfer a month for ${hold} days; bridge programs count months with volume, and a single transfer is usually below every tier.`,
      cost: 'about $3 per transfer',
      time: `${hold} days`,
    });
  } else if (fam === 'payments') {
    body.push({
      text: `Send five payments of $20 through ${name} on ${chain} to five different addresses you control, spaced over two weeks rather than in one sitting.`,
      cost: 'about $1 to $3 of fees per payment',
      time: '15 minutes per payment',
    });
    body.push({
      text: `Hold at least $${capital} of the asset ${name} settles in on ${chain} for ${hold} days, so the wallet has a balance as well as a history.`,
      cost: 'nothing beyond the balance',
      time: `${hold} days`,
    });
    body.push({
      text: `Check ${name}'s own documentation for a points or season page and register the wallet there if one exists; never pay a third party to claim anything.`,
      cost: 'free',
      time: '10 minutes',
    });
  } else if (fam === 'insurance') {
    body.push({
      text: `Buy $${capital} of cover from ${name} on ${chain} for a pool you actually use, and keep the policy active rather than letting it lapse after a week.`,
      cost: 'the premium, usually 2% to 5% of the cover',
      time: '15 minutes',
    });
    body.push({
      text: `Renew or extend the policy once a month for ${hold} days so the wallet shows a continuing buyer, which is the cohort an insurance launch counts.`,
      cost: 'a second premium, no gas beyond the renewal',
      time: `${hold} days`,
    });
    body.push({
      text: `Check ${name}'s own app or docs for a points page and register the wallet if it has one; a policy bought through a reseller may not be credited.`,
      cost: 'free',
      time: '10 minutes',
    });
  } else if (fam === 'launchpad') {
    body.push({
      text: `Complete ${name}'s allowlist or KYC step with the wallet that will mint, on ${chain}, and keep the confirmation.`,
      cost: 'free',
      time: '15 minutes',
    });
    body.push({
      text: `Take part in one mint round with $${capital} and claim the result, then repeat in a second round: a launchpad counts participants across rounds, not one deposit.`,
      cost: `$${gas} of gas and the $${capital} commitment`,
      time: '20 minutes a round',
    });
    body.push({
      text: `Hold whatever you minted for ${hold} days rather than selling on the first day, and check the launchpad's own points page monthly.`,
      cost: 'nothing beyond the position',
      time: `${hold} days`,
    });
  } else {
    body.push({
      text: `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open rather than moving the funds straight back out.`,
      cost: `$${gas} of gas and the $${capital} deposit`,
      time: '15 minutes',
    });
    body.push({
      text: `Make one more qualifying action in the first week, such as a swap, a borrow or a vote, so the wallet has more than a single deposit to its name.`,
      cost: 'about $3 of gas',
      time: '10 minutes',
    });
    body.push({
      text: `Hold for ${hold} days and return weekly to claim or compound, so the activity is counted in more than one snapshot.`,
      cost: 'about $2 a week',
      time: `${hold} days`,
    });
  }

  if (second !== null) {
    body.push({
      text: `${name} also counts TVL on ${second}: repeat the smallest step there once, so the wallet is seen on both chains rather than only ${chain}.`,
      cost: 'about $4 of gas plus a bridge fee',
      time: '20 minutes',
    });
  }

  const verify: FarmStep = {
    text: `Before withdrawing, open ${name}'s own app or documentation and look for a points, season or claim page; register the wallet there if one exists, and never pay anyone to claim.`,
    cost: 'free to check',
    time: '10 minutes',
  };
  const log: FarmStep = {
    text: `Write the wallet address, each date and every transaction hash into a farm log, so the position can be repeated next season or unwound without guesswork.`,
    cost: 'nothing but the note',
    time: '5 minutes',
  };

  return [setup, ...body, verify, log];
}

/** An already-trading protocol: its token exists, so its value is the market's own. */
export function liveRows(snapshot: Snapshot, limit = 30): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlugOrder(a.slug, b.slug))
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** A board row's compact form for data.js, with the plan and the hint the page shows. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    on_watchlist: row.on_watchlist,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    growth_pct: row.model.growth_pct,
    growth_multiplier: row.model.growth_multiplier,
    age_multiplier: row.model.age_multiplier,
    capped: row.model.capped,
    hint: hintFor(row, capitalFor(row.tvl_usd), holdDaysFor(row.age_days)),
    farm: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watch = new Set(snapshot.watchlist);
  const ages = board.map((r) => r.age_days).filter((d): d is number => d !== null).sort((a, b) => a - b);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    protocol_count: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    set_aside_size: snapshot.protocols.length - board.length,
    top_implied_usd: board.length > 0 ? board[0]!.implied_value_usd : 0,
    median_age_days: ages.length > 0 ? ages[Math.floor(ages.length / 2)]! : 0,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value above the ceiling`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
