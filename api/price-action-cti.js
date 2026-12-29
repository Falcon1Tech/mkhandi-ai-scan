// MKHANDI AI SCAN — Collaborative Timeframe Intelligence (CTI)
// Profile-specific role mapping and prompt directive. The model must use supplied chart
// evidence; this module does not fabricate candles or calculate unseen market data.
const PROFILE_ROLES = Object.freeze({
  SCALP: { context: "H1", setup: "M15", execution: "M5", personality: "short-term opportunities, fast structural shifts, controlled pullbacks and continuation entries" },
  INTRADAY: { context: "H4", setup: "H1", execution: "M15", personality: "intraday directional moves, meaningful structural breaks, retests and session opportunities" },
  SWING: { context: "D1", setup: "H4", execution: "H1", personality: "major market movements, significant retracements, trend continuation and structural reversals" },
  SNIPER: { context: "M15", setup: "M5", execution: "M1", personality: "precision entries, microstructure transitions, liquidity reactions and tight structural invalidation" }
});

function buildDirective(profileName, profile) {
  const key = String(profileName || "").toUpperCase();
  const roles = PROFILE_ROLES[key];
  if (!roles) {
    return "COLLABORATIVE TIMEFRAME INTELLIGENCE: Use the selected profile's explicit three chart slots. Assign distinct context, setup and execution responsibilities; do not invent or substitute timeframes.";
  }
  const supplied = Array.isArray(profile?.required) ? profile.required : [];
  if (supplied.length !== 3 || supplied[0] !== roles.context || supplied[1] !== roles.setup || supplied[2] !== roles.execution) {
    throw new Error("MKHANDI CTI profile configuration mismatch for " + key + ".");
  }
  return [
    "MKHANDI COLLABORATIVE TIMEFRAME INTELLIGENCE (CTI) — MASTER DIRECTIVE.",
    "Selected profile: " + key + ". Trading personality: " + roles.personality + ".",
    "The three required charts have distinct, non-interchangeable responsibilities:",
    roles.context + " = CONTEXT INTELLIGENCE: establish major market environment, dominant/external structure, meaningful swing highs/lows, major roof/floor, location, trend maturity and liquidity context. This timeframe supplies context, NOT mandatory directional permission.",
    roles.setup + " = SETUP INTELLIGENCE: identify the developing opportunity, internal structure, BOS/CHoCH, reversal versus retracement, continuation, breakout, retest, range transition, pattern and the structural trigger being approached or confirmed.",
    roles.execution + " = EXECUTION INTELLIGENCE: determine whether an actionable entry trigger has actually occurred; inspect microstructure, rejection/engulfing/displacement, entry location, structural invalidation, remaining target space and execution risk.",
    "Analyse each timeframe independently first, then reconcile the evidence into ONE unified decision. These are three collaborating analysts, NOT three votes and NOT three independent BUY/SELL signals. Never use majority voting.",
    "TIMEFRAME CONVERSATION: Explain what each timeframe contributes and how the structures relate. Distinguish a lower-timeframe pullback inside a higher-timeframe trend from a genuine reversal. Detect continuation, countertrend reversal, retracement, failed breakout, structural transition, consolidation and genuine unresolved conflict.",
    "NO AUTOMATIC HIGHER-TIMEFRAME VETO: A bearish context chart does not automatically reject a bullish reversal at well-evidenced support on the setup chart with a valid execution trigger. A bullish context chart does not automatically reject a bearish reversal at well-evidenced resistance. Classify these as countertrend opportunities, explain the extra risk and qualify only when location, structure, trigger, invalidation and risk/reward support them.",
    "Use CONFLICT only when nearby opposing structure materially blocks the proposed entry or makes direction genuinely unresolved. Ordinary higher-timeframe disagreement, neutral context, or a corrective leg must be PARTIAL or NEUTRAL_CORRECTIVE, not CONFLICT.",
    "Do not wait for the context timeframe candle to close when the setup and execution timeframes have already produced a valid, profile-appropriate trigger. Do not promote a setup before the execution trigger is present.",
    "PROFILE PERSONALITY: SCALP seeks shorter movements and avoids chasing extended candles; INTRADAY prioritises meaningful intraday structure and session movement; SWING prioritises larger structural moves and gives setups room to develop; SNIPER prioritises precise microstructure entries and tight, structurally justified invalidation. Apply profile-appropriate patience, entry sensitivity and holding horizon without changing the configured chart stack.",
    "PRICE ACTION PRECEDENCE: Market structure, price location, candle behaviour, swing points, support/resistance, breakout/retest and trend behaviour establish the primary narrative. ICT/SMC concepts such as liquidity, order blocks, FVGs and inducement are supporting context only; their absence must not veto otherwise valid price action.",
    "SCORING: The existing higher_timeframe_alignment score component measures the QUALITY/RELEVANCE of higher-timeframe context, not whether its directional label matches the trade. Award context points for meaningful support/resistance, location, room to target and a coherent explanation even for a justified countertrend setup. Do not automatically score a countertrend setup as zero.",
    "QUALIFICATION: Evaluate structural quality, location, setup evidence, execution trigger, invalidation distance, target space and risk/reward. A conditional candidate may be surfaced from 50/100 when its trigger and invalidation are explicit and projected reward/risk is at least 1.2R. A confirmed signal additionally requires the execution trigger to have occurred and all risk/price validation to pass. Never lower standards or invent prices to increase signal frequency.",
    "OUTPUT: Return one unified trade decision. In timeframe_analysis and summary, state the context finding, setup finding, execution finding, their relationship, the opportunity classification, exact activation trigger and invalidation. Do not present three competing directional recommendations.",
    "EVIDENCE INTEGRITY: Use only the supplied screenshots and clearly labelled technical context. Validate every visible timeframe label. Never infer lower-timeframe candles from a higher-timeframe screenshot. If a required chart is missing, mismatched or unreadable, explain the limitation and do not silently substitute it.",
    "Preserve all existing profile, risk, signal lifecycle, conditional setup, second-entry, pattern, spike detection and MMS behaviour. MMS remains limited to the two manual roof/floor anchor prices."
  ].join(" ");
}

module.exports = { PROFILE_ROLES, buildDirective };
