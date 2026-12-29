// MKHANDI AI SCAN — server-side chart analysis endpoint
// Vercel Node.js function. OpenAI credentials remain server-side.
module.exports.config = { api: { bodyParser: false }, maxDuration: 60 };

const MAX_BODY_BYTES = 18 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const { buildDirective } = require("./price-action-cti");
const { buildMarketIntelligenceDirective } = require("./market-intelligence");

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Uploaded charts are too large. Please use smaller screenshots."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseMultipart(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || "");
  if (!match) throw Object.assign(new Error("Expected a multipart chart upload. Please retry the upload."), { status: 400 });
  const boundary = Buffer.from("--" + (match[1] || match[2]).trim());
  const fields = Object.create(null);
  let cursor = 0;

  while (cursor < buffer.length) {
    const marker = buffer.indexOf(boundary, cursor);
    if (marker < 0) break;
    let partStart = marker + boundary.length;
    if (buffer.subarray(partStart, partStart + 2).toString() === "--") break;
    if (buffer.subarray(partStart, partStart + 2).toString() === "\r\n") partStart += 2;

    const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), partStart);
    if (headerEnd < 0) break;
    const nextBoundary = buffer.indexOf(boundary, headerEnd + 4);
    if (nextBoundary < 0) break;

    const headers = buffer.subarray(partStart, headerEnd).toString("latin1");
    let dataEnd = nextBoundary;
    if (buffer.subarray(dataEnd - 2, dataEnd).toString() === "\r\n") dataEnd -= 2;
    const data = buffer.subarray(headerEnd + 4, dataEnd);

    const headerLines = headers.split(/\r?\n/);
    const disposition = headerLines.find(line => /^content-disposition:/i.test(line)) || "";
    const nameMatch = /(?:^|;)\s*name="([^"]+)"/i.exec(disposition);
    const filenameMatch = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition);
    if (nameMatch) {
      const name = nameMatch[1];
      if (filenameMatch) {
        const typeLine = headerLines.find(line => /^content-type:/i.test(line)) || "";
        const typeMatch = /^content-type:\s*([^\r\n]+)/i.exec(typeLine);
        fields[name] = {
          filename: filenameMatch[1],
          contentType: (typeMatch?.[1] || "application/octet-stream").trim().toLowerCase(),
          data: Buffer.from(data)
        };
      } else {
        fields[name] = data.toString("utf8");
      }
    }
    cursor = nextBoundary;
  }
  return fields;
}

function imageToDataUrl(file, label) {
  if (!file || !Buffer.isBuffer(file.data) || !file.data.length) throw Object.assign(new Error("Missing chart image: " + label), { status: 400 });
  if (!ALLOWED_TYPES.has(file.contentType)) throw Object.assign(new Error(label + " must be a JPEG, PNG, WEBP, or GIF image."), { status: 415 });
  if (file.data.length > MAX_IMAGE_BYTES) throw Object.assign(new Error(label + " is too large. Please upload an image under 8 MB."), { status: 413 });
  return "data:" + file.contentType + ";base64," + file.data.toString("base64");
}

const outputSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    instrument: { type: "string" },
    instrument_identification: { type: "string" },
    instrument_matches_selection: { type: "boolean" },
    chart_validation: { type: "array", items: { type: "object", additionalProperties: false, properties: { expected_timeframe: { type: "string" }, detected_timeframe: { type: "string" }, timeframe_matches: { type: "boolean" }, readable: { type: "boolean" }, orientation: { type: "string", enum: ["PORTRAIT", "LANDSCAPE", "SQUARE", "UNCLEAR"] }, notes: { type: "string" } }, required: ["expected_timeframe","detected_timeframe","timeframe_matches","readable","orientation","notes"] } },
    pending_order_type: { type: "string", enum: ["MARKET", "BUY LIMIT", "SELL LIMIT", "BUY STOP", "SELL STOP", "NONE"] },
    pending_order_price: { type: ["number", "null"] },
    entry_type_reason: { type: "string" },
    recommended_entries: { type: "integer", minimum: 0, maximum: 3 },
    position_sizing_guidance: { type: "string" },
    executionTimeframe: { type: "string" },
    trade_style: { type: "string", enum: ["SNIPER", "SCALP", "INTRADAY", "SWING"] },
    recommendation: { type: "string", enum: ["BUY", "SELL", "NO TRADE"] },
    overall_bias: { type: "string", enum: ["BULLISH", "BEARISH", "NEUTRAL"] },
    confidence: { type: "number", minimum: 0, maximum: 100 },
    timeframe_confluence: { type: "string", enum: ["ALIGNED", "PARTIAL", "NEUTRAL_CORRECTIVE", "CONFLICT"] },
    opportunity_phase: { type: "string", enum: ["EARLY", "ACTIVE", "MISSED_EXTENDED", "UNCLEAR"] },
    evidence_quality: { type: "string", enum: ["HIGH", "MODERATE", "LOW", "INSUFFICIENT"] },
    spike_belt_status: { type: "string", enum: ["WATCH", "ELEVATED_RISK", "DETECTED", "EXHAUSTION", "NOT_OBSERVED"] },
    trigger_confirmation: { type: "string" },
    suggested_scan_profile: { type: "string", enum: ["SNIPER", "SCALP", "INTRADAY", "SWING", "NONE"] },
    profile_suggestion_reason: { type: "string" },
    setup_type: { type: "string", enum: ["TREND_CONTINUATION", "COUNTERTREND_CONTINUATION", "REVERSAL", "RETRACEMENT", "BREAKOUT", "BREAK_AND_RETEST", "RANGE_BREAKOUT", "LIQUIDITY_SWEEP_REVERSAL", "FAILED_BREAKOUT", "SECOND_ENTRY", "MISSED_ENTRY_RECOVERY", "CONTINUATION", "RETEST", "REJECTION", "RANGE", "UNCLEAR"] },
    qualification_state: { type: "string", enum: ["CONFIRMED", "CONDITIONAL", "NOT_QUALIFIED"] },
    relationship_classification: { type: "string", enum: ["RETRACEMENT", "REVERSAL", "CONTINUATION", "COUNTERTREND", "COUNTERTREND_REVERSAL", "FAILED_BREAKOUT", "STRUCTURAL_TRANSITION", "CONSOLIDATION", "DIRECTIONAL_UNCERTAINTY"] },
    timeframe_structure_memory: { type: "array", maxItems: 3, items: { type: "object", additionalProperties: false, properties: {
      timeframe: { type: "string" }, responsibility: { type: "string", enum: ["CONTEXT", "SETUP", "EXECUTION"] },
      previous_swing_high: { type: "string" }, previous_swing_low: { type: "string" },
      active_swing_high: { type: "string" }, active_swing_low: { type: "string" },
      internal_structure: { type: "string" }, external_structure: { type: "string" },
      previous_bos_choch: { type: "string" }, support_resistance: { type: "string" },
      breakout_retest: { type: "string" }, structural_invalidation: { type: "string" },
      trend_or_range_state: { type: "string", enum: ["TREND_UP", "TREND_DOWN", "RANGE", "TRANSITION", "UNCLEAR"] }
    }, required: ["timeframe","responsibility","previous_swing_high","previous_swing_low","active_swing_high","active_swing_low","internal_structure","external_structure","previous_bos_choch","support_resistance","breakout_retest","structural_invalidation","trend_or_range_state"] } },
    price_action_intelligence_score: { type: "object", additionalProperties: false, properties: {
      structural_quality: { type: "integer", minimum: 0, maximum: 20 },
      market_location: { type: "integer", minimum: 0, maximum: 15 },
      candlestick_confirmation: { type: "integer", minimum: 0, maximum: 15 },
      momentum_displacement: { type: "integer", minimum: 0, maximum: 15 },
      pattern_quality: { type: "integer", minimum: 0, maximum: 15 },
      money_concepts_confluence: { type: "integer", minimum: 0, maximum: 10 },
      execution_quality: { type: "integer", minimum: 0, maximum: 10 },
      total: { type: "integer", minimum: 0, maximum: 100 },
      score_type: { type: "string" }
    }, required: ["structural_quality","market_location","candlestick_confirmation","momentum_displacement","pattern_quality","money_concepts_confluence","execution_quality","total","score_type"] },
    use_mms_fibonacci: { type: "boolean" },
    range_high: { type: ["number", "null"] },
    range_low: { type: ["number", "null"] },
    mms_anchor_timeframe: { type: "string" },
    mms_anchor_basis: { type: "string" },
    mms_anchor_instruction: { type: "string" },
    summary: { type: "string" },
    market_structure: { type: "string" },
    timeframe_analysis: { type: "string" },
    entry: { type: ["number", "null"] },
    stop_loss: { type: ["number", "null"] },
    take_profit_1: { type: ["number", "null"] },
    take_profit_2: { type: ["number", "null"] },
    trailing_stop_plan: { type: "string" },
    risk_reward: { type: ["number", "null"] },
    invalidation: { type: "string" },
    support_resistance_map: { type: "string" },
    historical_levels_analysis: { type: "string" },
    historical_levels: { type: "array", maxItems: 6, items: { type: "object", additionalProperties: false, properties: {
      level_type: { type: "string", enum: ["ROOF","FLOOR"] },
      price: { type: "string" },
      timeframe: { type: "string" },
      origin: { type: "string" },
      current_status: { type: "string", enum: ["VALID","TESTED","FLIPPED_TO_SUPPORT","FLIPPED_TO_RESISTANCE","BROKEN","INVALIDATED","UNCLEAR"] },
      current_role: { type: "string" },
      relevance: { type: "string" }
    }, required: ["level_type","price","timeframe","origin","current_status","current_role","relevance"] } },
    market_structure_intelligence: {
      type: "object", additionalProperties: false,
      properties: {
        current_structure: { type: "object", additionalProperties: false, properties: {
          formation: { type: "string" }, direction: { type: "string", enum: ["BULLISH","BEARISH","RANGE","UNCLEAR"] },
          active_roof: { type: "string" }, active_floor: { type: "string" }, status: { type: "string", enum: ["INTACT","DEVELOPING","BROKEN","RETESTING","INVALIDATED","UNCLEAR"] }, trigger: { type: "string" }
        }, required: ["formation","direction","active_roof","active_floor","status","trigger"] },
        previous_structure: { type: "object", additionalProperties: false, properties: {
          previous_roof: { type: "string" }, previous_floor: { type: "string" }, formation: { type: "string" }, status: { type: "string" }, transition: { type: "string" }
        }, required: ["previous_roof","previous_floor","formation","status","transition"] },
        critical_resistance: { type: "array", maxItems: 2, items: { type: "object", additionalProperties: false, properties: {
          level: { type: "string" }, timeframe: { type: "string" }, classification: { type: "string", enum: ["MINOR","MAJOR","MINOR + MAJOR","UNAVAILABLE"] }, role: { type: "string" }
        }, required: ["level","timeframe","classification","role"] } },
        critical_support: { type: "array", maxItems: 2, items: { type: "object", additionalProperties: false, properties: {
          level: { type: "string" }, timeframe: { type: "string" }, classification: { type: "string", enum: ["MINOR","MAJOR","MINOR + MAJOR","UNAVAILABLE"] }, role: { type: "string" }
        }, required: ["level","timeframe","classification","role"] } },
        minor_resistance: { type: "object", additionalProperties: false, properties: {
          level: { type: "string" }, timeframe: { type: "string" }, classification: { type: "string", enum: ["MINOR","MAJOR","MINOR + MAJOR","UNAVAILABLE"] }, reason: { type: "string" }
        }, required: ["level","timeframe","classification","reason"] },
        minor_support: { type: "object", additionalProperties: false, properties: {
          level: { type: "string" }, timeframe: { type: "string" }, classification: { type: "string", enum: ["MINOR","MAJOR","MINOR + MAJOR","UNAVAILABLE"] }, reason: { type: "string" }
        }, required: ["level","timeframe","classification","reason"] },
        signal_lifecycle: { type: "object", additionalProperties: false, properties: {
          status: { type: "string", enum: ["DEVELOPING","BREAKOUT CONFIRMED","RETEST CONFIRMED","ACTIVE — ENTRY AVAILABLE","ACTIVE — ORIGINAL ENTRY MISSED","WAITING FOR RETRACEMENT","RETRACEMENT ENTRY AVAILABLE","INVALIDATED","COMPLETED","NO ACTIVE SIGNAL"] },
          original_entry: { type: "string" }, original_invalidation: { type: "string" }, next_entry_zone: { type: "string" }, required_confirmation: { type: "string" }, explanation: { type: "string" }
        }, required: ["status","original_entry","original_invalidation","next_entry_zone","required_confirmation","explanation"] },
        second_entry: { type: "object", additionalProperties: false, properties: {
          direction: { type: "string", enum: ["BUY","SELL","NONE"] }, availability: { type: "string", enum: ["AVAILABLE","DEVELOPING","WAITING","UNAVAILABLE"] },
          entry_zone: { type: "string" }, required_confirmation: { type: "string" }, execution_timeframe: { type: "string" }, invalidation: { type: "string" },
          next_target: { type: "string" }, risk_reward: { type: ["number","null"] }, setup_confidence_score: { type: "integer", minimum: 0, maximum: 100 }, reason: { type: "string" }
        }, required: ["direction","availability","entry_zone","required_confirmation","execution_timeframe","invalidation","next_target","risk_reward","setup_confidence_score","reason"] },
        confidence_breakdown: { type: "object", additionalProperties: false, properties: {
          higher_timeframe_alignment: { type: "integer", minimum: 0, maximum: 20 }, clear_structure: { type: "integer", minimum: 0, maximum: 20 },
          confirmed_break: { type: "integer", minimum: 0, maximum: 20 }, retest_or_continuation_pullback: { type: "integer", minimum: 0, maximum: 20 },
          momentum_pattern_confluence: { type: "integer", minimum: 0, maximum: 10 }, target_space_and_risk_reward: { type: "integer", minimum: 0, maximum: 10 },
          total: { type: "integer", minimum: 0, maximum: 100 }, score_type: { type: "string" }
        }, required: ["higher_timeframe_alignment","clear_structure","confirmed_break","retest_or_continuation_pullback","momentum_pattern_confluence","target_space_and_risk_reward","total","score_type"] }
      },
      required: ["current_structure","previous_structure","critical_resistance","critical_support","minor_resistance","minor_support","signal_lifecycle","second_entry","confidence_breakdown"]
    },
    next_review_guidance: { type: "string" },
    supply_demand_zones: { type: "string" },
    round_number_levels: { type: "string" },
    potential_entry: { type: "string" },
    potential_stop_loss: { type: "string" },
    potential_tp1: { type: "string" },
    potential_tp2: { type: "string" },
    potential_risk_reward: { type: "string" },
    candidate_state: { type: "string", enum: ["READY", "WATCH", "NONE"] },
    candidate_direction: { type: "string", enum: ["BUY", "SELL", "NONE"] },
    pattern_analysis: { type: "string" },
    pattern_detections: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      pattern: { type: "string", enum: ["BULLISH_ENGULFING","BEARISH_ENGULFING","THREE_WHITE_SOLDIERS","THREE_BLACK_CROWS","RISING_WEDGE","FALLING_WEDGE","ASCENDING_TRIANGLE","DESCENDING_TRIANGLE","SYMMETRICAL_TRIANGLE","RANGE_BREAKOUT","RANGE_BREAKDOWN","BREAK_AND_RETEST","TRENDLINE_BREAKOUT","TRENDLINE_BREAK_RETEST","DOUBLE_TOP","DOUBLE_BOTTOM","TRIPLE_TOP","TRIPLE_BOTTOM","HEAD_AND_SHOULDERS","INVERSE_HEAD_AND_SHOULDERS","ROUNDING_TOP","ROUNDING_BOTTOM","CUP_AND_HANDLE","INVERSE_CUP_AND_HANDLE","BULLISH_FLAG","BEARISH_FLAG","PENNANT","HAMMER","SHOOTING_STAR","MORNING_STAR","EVENING_STAR","PIN_BAR","CHANNEL_BREAKOUT","NONE"] },
      direction: { type: "string", enum: ["BULLISH","BEARISH","NEUTRAL"] },
      timeframe: { type: "string" },
      stage: { type: "string", enum: ["FORMING","CONFIRMED","RETEST_PENDING","FAILED","WATCHING"] },
      confidence: { type: "number", minimum: 0, maximum: 100 },
      evidence: { type: "string" },
      trigger: { type: "string" }
    }, required: ["pattern","direction","timeframe","stage","confidence","evidence","trigger"] } },
    trendline_analysis: { type: "string" },
    breakout_analysis: { type: "string" },
    reversal_analysis: { type: "string" },
    conditional_scenarios: { type: "array", items: { type: "object", additionalProperties: false, properties: {
      setup_name: { type: "string" }, timeframe: { type: "string" },
      direction: { type: "string", enum: ["BUY","SELL","NONE"] },
      status: { type: "string", enum: ["FORMING","WAITING_FOR_BREAK","BREAK_CONFIRMED","RETEST_PENDING","ACTIVE","INVALIDATED","UNAVAILABLE"] },
      trigger_level: { type: "string" }, trigger_rule: { type: "string" }, entry_zone: { type: "string" },
      invalidation_level: { type: "string" }, invalidation_rule: { type: "string" },
      target_1: { type: "string" }, target_2: { type: "string" }, evidence: { type: "string" }
    }, required: ["setup_name","timeframe","direction","status","trigger_level","trigger_rule","entry_zone","invalidation_level","invalidation_rule","target_1","target_2","evidence"] } },
    expected_hold_duration: { type: "string" },
    time_based_exit_rule: { type: "string" },
    next_scan_timing: { type: "string" },
    next_scan_reason: { type: "string" },
    reasons: { type: "array", items: { type: "string" } },
    warnings: { type: "array", items: { type: "string" } }
  },
  required: ["candidate_state","candidate_direction","pattern_analysis","pattern_detections","trendline_analysis","breakout_analysis","reversal_analysis","conditional_scenarios","expected_hold_duration","time_based_exit_rule","next_scan_timing","next_scan_reason","instrument","instrument_identification","instrument_matches_selection","chart_validation","pending_order_type","pending_order_price","entry_type_reason","recommended_entries","position_sizing_guidance","executionTimeframe","trade_style","recommendation","overall_bias","confidence","timeframe_confluence","relationship_classification","qualification_state","timeframe_structure_memory","price_action_intelligence_score","opportunity_phase","evidence_quality","spike_belt_status","trigger_confirmation","suggested_scan_profile","profile_suggestion_reason","setup_type","use_mms_fibonacci","range_high","range_low","mms_anchor_timeframe","mms_anchor_basis","mms_anchor_instruction","summary","market_structure","timeframe_analysis","entry","stop_loss","take_profit_1","take_profit_2","trailing_stop_plan","risk_reward","invalidation","support_resistance_map","historical_levels_analysis","historical_levels","market_structure_intelligence","next_review_guidance","supply_demand_zones","round_number_levels","potential_entry","potential_stop_loss","potential_tp1","potential_tp2","potential_risk_reward","reasons","warnings"]
};

// Deterministic MMS Fibonacci engine. Coefficients are mapped from the range low (0.0) to range high (1.0).
// This keeps all prices reproducible; the AI identifies/assesses anchors, but does not calculate these levels.
// MMS manual overlay intentionally exposes only the two user-drawn anchor prices.
function calculateMmsFibonacciLevels(rangeLow, rangeHigh) {
  if (!Number.isFinite(rangeLow) || !Number.isFinite(rangeHigh) || rangeLow <= 0 || rangeHigh <= rangeLow) return null;
  return {
    range_low: Number(rangeLow.toFixed(8)),
    range_high: Number(rangeHigh.toFixed(8))
  };
}

function normalizeAndValidate(result, fields) {
  const direction = result.recommendation;
  let reasons = Array.isArray(result.reasons) ? result.reasons.slice(0, 8) : [];
  let warnings = Array.isArray(result.warnings) ? result.warnings.slice(0, 8) : [];
  let recommendation = direction;
  const scoreEvidence = result.market_structure_intelligence?.confidence_breakdown || {};
  const scoreParts = [
    [scoreEvidence.higher_timeframe_alignment,20],[scoreEvidence.clear_structure,20],
    [scoreEvidence.confirmed_break,20],[scoreEvidence.retest_or_continuation_pullback,20],
    [scoreEvidence.momentum_pattern_confluence,10],[scoreEvidence.target_space_and_risk_reward,10]
  ];
  const structuredScore = scoreParts.reduce((sum,[value,max]) => sum + Math.max(0,Math.min(max,Number(value)||0)),0);
  result.confidence = Math.min(Number.isFinite(result.confidence)?result.confidence:0,structuredScore);
  if (direction !== "NO TRADE" && structuredScore < 50) {
    recommendation = "NO TRADE";
    warnings.push("The evidence-weighted setup confidence is below 50/100; no actionable signal is authenticated.");
  }
  const chartChecks = Array.isArray(result.chart_validation) ? result.chart_validation.slice(0, 3) : [];
  const chartMismatch = result.instrument_matches_selection === false || chartChecks.length !== 3 ||
    chartChecks.some(check => check.timeframe_matches !== true || check.readable !== true);
  if (chartMismatch) {
    recommendation = "NO TRADE";
    warnings.push(result.instrument_matches_selection === false
      ? "The visible chart instrument does not match the selected asset. Correct the asset selection and upload matching charts."
      : "One or more uploaded charts are unreadable or their visible timeframe does not match the required slot. Re-upload the correct timeframe before considering a setup.");
  }
  const activeConfirmedScenario = Array.isArray(result.conditional_scenarios) && result.conditional_scenarios.some(s =>
    s && s.status === "ACTIVE" && s.direction === direction && ["BUY","SELL"].includes(s.direction));
  if (result.opportunity_phase === "MISSED_EXTENDED" && !activeConfirmedScenario) {
    recommendation = "NO TRADE";
    warnings.push("The opportunity is already extended or missed; do not chase the move.");
  }
  if (result.evidence_quality === "LOW" || result.evidence_quality === "INSUFFICIENT") {
    recommendation = "NO TRADE";
    warnings.push("Chart evidence quality is too weak to authenticate an actionable candidate.");
  }
  // MMS Fibonacci is optional context only; it never replaces structural trade levels.
  const mmsLevels = result.use_mms_fibonacci === true
    ? calculateMmsFibonacciLevels(result.range_low, result.range_high)
    : null;
  if (result.use_mms_fibonacci === true && !mmsLevels) {
    warnings.push("MMS was considered, but reliable range anchors were unavailable; structural price-action analysis was used.");
  }
  const [entry, sl, tp1, tp2] = [result.entry, result.stop_loss, result.take_profit_1, result.take_profit_2];
  const validPrices = [entry, sl, tp1, tp2].every(v => v === null || (typeof v === "number" && Number.isFinite(v) && v > 0));
  const geometryOk = entry !== null && sl !== null && tp1 !== null && tp2 !== null &&
    ((direction === "BUY" && sl < entry && tp1 > entry && tp2 >= tp1) ||
     (direction === "SELL" && sl > entry && tp1 < entry && tp2 <= tp1));
  if (!validPrices || (direction !== "NO TRADE" && !geometryOk)) {
    recommendation = "NO TRADE";
    warnings.push("Signal validation failed: prices were missing, invalid, or inconsistent with the proposed direction.");
  }
  if (recommendation !== "NO TRADE" && (!Number.isFinite(result.confidence) || result.confidence < 50)) {
    recommendation = "NO TRADE";
    warnings.push("Confidence did not meet MKHANDI's minimum 50% evidence-based setup confidence threshold.");
  }
  let rr = null;
  if (entry !== null && sl !== null && tp2 !== null && Math.abs(entry - sl) > 0) {
    rr = Number((Math.abs(tp2 - entry) / Math.abs(entry - sl)).toFixed(2));
    if (recommendation !== "NO TRADE" && rr < 1.2) {
      recommendation = "NO TRADE";
      warnings.push("Risk-to-reward did not meet MKHANDI's minimum 1:1.2 candidate threshold.");
    }
  }
  if (recommendation === "NO TRADE" && reasons.length === 0) reasons.push("The chart evidence does not yet support a reliable entry and invalidation level.");
  reasons = [...new Set(reasons)].slice(0, 5);
  warnings = [...new Set(warnings)].slice(0, 5);
  const selectedTF = String(fields.executionTimeframe || result.executionTimeframe || "M15").toUpperCase();
  const requestedStyle = String(fields.timeframeProfile || "").toUpperCase();
  const tradeStyle = ["SNIPER","SCALP","INTRADAY","SWING"].includes(requestedStyle) ? requestedStyle : (["M1","M5","M15"].includes(selectedTF) ? "SCALP" : (["H4","D1","W1","MN1"].includes(selectedTF) ? "SWING" : "INTRADAY"));
  // A rejected setup must never expose executable-looking entry/SL/TP figures in the primary trade cards.
  // Keep any conditional roadmap only in the explicitly labelled tentative-plan fields.
  const proposedDirection = ["BUY","SELL"].includes(result.candidate_direction) ? result.candidate_direction : (["BUY","SELL"].includes(direction) ? direction : "NONE");
  const candidateState = recommendation !== "NO TRADE" && !chartMismatch ? "READY" :
    (["WATCH","READY"].includes(result.candidate_state) && proposedDirection !== "NONE" && !chartMismatch &&
     result.opportunity_phase !== "MISSED_EXTENDED" &&
     ["HIGH","MODERATE"].includes(result.evidence_quality) ? "WATCH" : "NONE");
  const approvedTrade = recommendation !== "NO TRADE" && !chartMismatch;
  const qualificationState = approvedTrade ? "CONFIRMED" : (candidateState === "WATCH" ? "CONDITIONAL" : "NOT_QUALIFIED");
  const relationshipClassification = ["RETRACEMENT","REVERSAL","CONTINUATION","COUNTERTREND","COUNTERTREND_REVERSAL","FAILED_BREAKOUT","STRUCTURAL_TRANSITION","CONSOLIDATION","DIRECTIONAL_UNCERTAINTY"].includes(result.relationship_classification)
    ? result.relationship_classification
    : (result.timeframe_confluence === "CONFLICT" ? "DIRECTIONAL_UNCERTAINTY" : "CONTINUATION");
  return {
    ...result,
    trade_style: tradeStyle,
    candidate_state: candidateState,
    candidate_direction: candidateState === "NONE" ? "NONE" : proposedDirection,
    qualification_state: qualificationState,
    relationship_classification: relationshipClassification,
    timeframe_structure_memory: Array.isArray(result.timeframe_structure_memory) ? result.timeframe_structure_memory.slice(0,3) : [],
    price_action_intelligence_score: (() => {
      const s = result.price_action_intelligence_score || {};
      const parts = {
        structural_quality: Math.max(0,Math.min(20,Number(s.structural_quality)||0)),
        market_location: Math.max(0,Math.min(15,Number(s.market_location)||0)),
        candlestick_confirmation: Math.max(0,Math.min(15,Number(s.candlestick_confirmation)||0)),
        momentum_displacement: Math.max(0,Math.min(15,Number(s.momentum_displacement)||0)),
        pattern_quality: Math.max(0,Math.min(15,Number(s.pattern_quality)||0)),
        money_concepts_confluence: Math.max(0,Math.min(10,Number(s.money_concepts_confluence)||0)),
        execution_quality: Math.max(0,Math.min(10,Number(s.execution_quality)||0))
      };
      return {...parts,total:Object.values(parts).reduce((sum,n)=>sum+n,0),score_type:"PRICE ACTION INTELLIGENCE — NOT WIN PROBABILITY"};
    })(),
    market_structure_intelligence: (() => {
      const m = result.market_structure_intelligence || {};
      const safe = (v, fallback, max=300) => String(v || fallback).slice(0,max);
      const level = (v) => ({ level: safe(v?.level,"UNAVAILABLE",100), timeframe: safe(v?.timeframe,"Not established",12), classification: ["MINOR","MAJOR","MINOR + MAJOR","UNAVAILABLE"].includes(v?.classification) ? v.classification : "UNAVAILABLE", role: safe(v?.role || v?.reason,"No reliable structural evidence",220) });
      const confidence = m.confidence_breakdown || {};
      const parts = {
        higher_timeframe_alignment: Math.max(0,Math.min(20,Number(confidence.higher_timeframe_alignment)||0)),
        clear_structure: Math.max(0,Math.min(20,Number(confidence.clear_structure)||0)),
        confirmed_break: Math.max(0,Math.min(20,Number(confidence.confirmed_break)||0)),
        retest_or_continuation_pullback: Math.max(0,Math.min(20,Number(confidence.retest_or_continuation_pullback)||0)),
        momentum_pattern_confluence: Math.max(0,Math.min(10,Number(confidence.momentum_pattern_confluence)||0)),
        target_space_and_risk_reward: Math.max(0,Math.min(10,Number(confidence.target_space_and_risk_reward)||0))
      };
      const total = Object.values(parts).reduce((sum,n)=>sum+n,0);
      const levelList = (items) => {
        const values = Array.isArray(items) ? items.slice(0,2).map(level) : [];
        while (values.length < 2) values.push({level:"UNAVAILABLE",timeframe:"Not established",classification:"UNAVAILABLE",role:"Chart evidence does not support another distinct level."});
        return values;
      };
      const se = m.second_entry || {};
      const secondDirection = ["BUY","SELL"].includes(se.direction) ? se.direction : "NONE";
      const secondScore = Math.max(0,Math.min(100,Number(se.setup_confidence_score)||0));
      const secondRR = Number.isFinite(se.risk_reward) ? se.risk_reward : null;
      const secondFieldsReady = Boolean(se.entry_zone && se.invalidation && se.next_target && se.required_confirmation);
      const secondAvailability = se.availability === "AVAILABLE" && secondDirection !== "NONE" && secondScore >= 60 && secondRR !== null && secondRR >= 1.2 && secondFieldsReady
        ? "AVAILABLE" : (["DEVELOPING","WAITING"].includes(se.availability) && secondDirection !== "NONE" ? se.availability : "UNAVAILABLE");
      return {
        current_structure: { formation:safe(m.current_structure?.formation,"Not reliably identifiable"), direction:["BULLISH","BEARISH","RANGE","UNCLEAR"].includes(m.current_structure?.direction)?m.current_structure.direction:"UNCLEAR", active_roof:safe(m.current_structure?.active_roof,"UNAVAILABLE",100), active_floor:safe(m.current_structure?.active_floor,"UNAVAILABLE",100), status:["INTACT","DEVELOPING","BROKEN","RETESTING","INVALIDATED","UNCLEAR"].includes(m.current_structure?.status)?m.current_structure.status:"UNCLEAR", trigger:safe(m.current_structure?.trigger,"No confirmed structural trigger",300) },
        previous_structure: { previous_roof:safe(m.previous_structure?.previous_roof,"UNAVAILABLE",100), previous_floor:safe(m.previous_structure?.previous_floor,"UNAVAILABLE",100), formation:safe(m.previous_structure?.formation,"No previous formation confirmed",160), status:safe(m.previous_structure?.status,"Historical reference",100), transition:safe(m.previous_structure?.transition,"No confirmed transition",300) },
        critical_resistance:levelList(m.critical_resistance),
        critical_support:levelList(m.critical_support),
        minor_resistance:level(m.minor_resistance), minor_support:level(m.minor_support),
        signal_lifecycle:{ status:["DEVELOPING","BREAKOUT CONFIRMED","RETEST CONFIRMED","ACTIVE — ENTRY AVAILABLE","ACTIVE — ORIGINAL ENTRY MISSED","WAITING FOR RETRACEMENT","RETRACEMENT ENTRY AVAILABLE","INVALIDATED","COMPLETED","NO ACTIVE SIGNAL"].includes(m.signal_lifecycle?.status)?m.signal_lifecycle.status:"NO ACTIVE SIGNAL", original_entry:safe(m.signal_lifecycle?.original_entry,"Not established",100), original_invalidation:safe(m.signal_lifecycle?.original_invalidation,"Not established",100), next_entry_zone:safe(m.signal_lifecycle?.next_entry_zone,"Not established",160), required_confirmation:safe(m.signal_lifecycle?.required_confirmation,"No confirmed trigger",300), explanation:safe(m.signal_lifecycle?.explanation,"No active signal lifecycle evidence",350) },
        second_entry:{ direction:secondDirection, availability:secondAvailability, entry_zone:safe(se.entry_zone,"Not established",120), required_confirmation:safe(se.required_confirmation,"No separate trigger confirmed",300), execution_timeframe:safe(se.execution_timeframe,fields.executionTimeframe||"Not established",12), invalidation:safe(se.invalidation,"Not established",120), next_target:safe(se.next_target,"Not established",120), risk_reward:secondRR, setup_confidence_score:secondScore, reason:safe(se.reason,"No independent second-entry evidence confirmed",350) },
        confidence_breakdown:{...parts,total,score_type:"SETUP CONFIDENCE — NOT WIN PROBABILITY"}
      };
    })(),
    historical_levels_analysis: String(result.historical_levels_analysis || "No reliable historical roof/floor levels could be confirmed from the supplied chart history."),
    historical_levels: Array.isArray(result.historical_levels) ? result.historical_levels.slice(0,6).map(level => ({
      level_type: ["ROOF","FLOOR"].includes(level.level_type) ? level.level_type : "ROOF",
      price: String(level.price || "Not reliably readable").slice(0,100),
      timeframe: String(level.timeframe || "Not specified").slice(0,12),
      origin: String(level.origin || "Historical structure").slice(0,180),
      current_status: ["VALID","TESTED","FLIPPED_TO_SUPPORT","FLIPPED_TO_RESISTANCE","BROKEN","INVALIDATED","UNCLEAR"].includes(level.current_status) ? level.current_status : "UNCLEAR",
      current_role: String(level.current_role || "Role not established").slice(0,220),
      relevance: String(level.relevance || "No clear relevance established").slice(0,300)
    })) : [],
    pattern_analysis: String(result.pattern_analysis || "Pattern assessment unavailable."),
    pattern_detections: Array.isArray(result.pattern_detections) ? result.pattern_detections.slice(0, 6) : [],
    trendline_analysis: String(result.trendline_analysis || "No reliable trendline assessment returned."),
    breakout_analysis: String(result.breakout_analysis || "No reliable breakout assessment returned."),
    reversal_analysis: String(result.reversal_analysis || "No reliable reversal assessment returned."),
    conditional_scenarios: Array.isArray(result.conditional_scenarios) ? result.conditional_scenarios.slice(0,4).map(s => ({
      setup_name: String(s.setup_name || "Conditional setup").slice(0,100),
      timeframe: String(s.timeframe || "Not specified").slice(0,12),
      direction: ["BUY","SELL","NONE"].includes(s.direction) ? s.direction : "NONE",
      status: ["FORMING","WAITING_FOR_BREAK","BREAK_CONFIRMED","RETEST_PENDING","ACTIVE","INVALIDATED","UNAVAILABLE"].includes(s.status) ? s.status : "UNAVAILABLE",
      trigger_level: String(s.trigger_level || "Not reliably readable").slice(0,120),
      trigger_rule: String(s.trigger_rule || "Wait for a confirmed price event.").slice(0,500),
      entry_zone: String(s.entry_zone || "Not established").slice(0,120),
      invalidation_level: String(s.invalidation_level || "Not established").slice(0,120),
      invalidation_rule: String(s.invalidation_rule || "Invalidate if the setup structure fails.").slice(0,500),
      target_1: String(s.target_1 || "Not established").slice(0,120),
      target_2: String(s.target_2 || "Not established").slice(0,120),
      evidence: String(s.evidence || "").slice(0,500)
    })) : [],
    expected_hold_duration: String(result.expected_hold_duration || (recommendation === "NO TRADE" ? "No holding period yet — wait for activation." : "Reassess at the next execution-timeframe structure event.")).slice(0,300),
    time_based_exit_rule: String(result.time_based_exit_rule || "Reassess if price stalls and fails to progress; never widen the stop.").slice(0,500),
    next_scan_timing: String(result.next_scan_timing || "Rescan at the next relevant execution-timeframe candle close or when the mapped trigger level is reached.").slice(0,300),
    next_scan_reason: String(result.next_scan_reason || result.next_review_guidance || "Wait for a material price event at the mapped level.").slice(0,500),
    instrument: (() => { const raw = String(result.instrument_identification || result.instrument || fields.instrument || "Unidentified asset"); const m = raw.match(/\b(Boom|Crash)\s*(\d+)\b/i); if (m) return m[1][0].toUpperCase()+m[1].slice(1).toLowerCase()+" "+m[2]; if (/\bstep\s*index\b/i.test(raw)) return "Step Index"; return "Unidentified asset"; })(),
    instrument_identification: (() => { const raw = String(result.instrument_identification || result.instrument || fields.instrument || "Unidentified asset"); const m = raw.match(/\b(Boom|Crash)\s*(\d+)\b/i); if (m) return m[1][0].toUpperCase()+m[1].slice(1).toLowerCase()+" "+m[2]; if (/\bstep\s*index\b/i.test(raw)) return "Step Index"; return "Unidentified asset"; })(),
    instrument_matches_selection: result.instrument_matches_selection !== false,
    chart_validation: chartChecks,
    pending_order_type: result.pending_order_type || "NONE",
    pending_order_price: Number.isFinite(result.pending_order_price) ? result.pending_order_price : null,
    entry_type_reason: String(result.entry_type_reason || ""),
    recommended_entries: recommendation === "NO TRADE" ? 0 : Math.max(1,Math.min(3,Number(result.recommended_entries)||1)),
    position_sizing_guidance: String(result.position_sizing_guidance || "Use a fixed account-risk percentage and calculate lots from the MT5 contract specification; do not guess lot size."),
    executionTimeframe: String(fields.executionTimeframe || result.executionTimeframe || "Not specified").slice(0, 12),
    recommendation,
    entry: approvedTrade ? entry : null,
    stop_loss: approvedTrade ? sl : null,
    take_profit_1: approvedTrade ? tp1 : null,
    take_profit_2: approvedTrade ? tp2 : null,
    risk_reward: approvedTrade ? rr : null,
    mms_fibonacci: mmsLevels,
    mms_anchor_timeframe: String(mmsLevels && ["H1","M15","M5","H4"].includes(String(result.mms_anchor_timeframe || "").toUpperCase()) ? String(result.mms_anchor_timeframe).toUpperCase() : (mmsLevels ? "M15" : "Not established")).slice(0,20),
    mms_anchor_basis: String(result.mms_anchor_basis || (mmsLevels ? "Confirmed horizontal structure; formation not specified" : "No reliable range anchors")).slice(0,240),
    mms_anchor_instruction: String(result.mms_anchor_instruction || (mmsLevels ? "Place the Fibonacci range tool's 0.0 anchor at the range floor (SELL) and its 1.0 anchor at the range roof (BUY)." : "Do not draw the MMS range yet; wait for a clearly defined floor and roof.")).slice(0,500),
    score: Number.isFinite(result.confidence) ? result.confidence : 0,
    execution_timeframe: String(fields.executionTimeframe || result.executionTimeframe || "M15").slice(0, 12),
    tp1: approvedTrade ? tp1 : null,
    tp2: approvedTrade ? tp2 : null,
    setup_type: result.setup_type || (recommendation === "NO TRADE" ? "UNCLEAR" : "CONTINUATION"),
    suggested_scan_profile: recommendation === "NO TRADE" ? (["SNIPER","SCALP","INTRADAY","SWING"].includes(result.suggested_scan_profile) && result.suggested_scan_profile !== tradeStyle ? result.suggested_scan_profile : "NONE") : "NONE",
    profile_suggestion_reason: recommendation === "NO TRADE" ? String(result.profile_suggestion_reason || "The current timeframe combination did not provide a clearer alternative profile.") : "",
    signal_authentication: approvedTrade ? "AUTHENTICATED_CANDIDATE" : "NOT_AUTHENTICATED",
    gate_status: approvedTrade ? "AUTHENTICATED · MANUAL TRIGGER STILL REQUIRED" : "REJECTED / WAIT · GATE NOT PASSED",
    timeframe_confluence: result.timeframe_confluence || "NEUTRAL_CORRECTIVE",
    opportunity_phase: result.opportunity_phase || "UNCLEAR",
    evidence_quality: result.evidence_quality || "INSUFFICIENT",
    spike_belt_status: result.spike_belt_status || "NOT_OBSERVED",
    trigger_confirmation: String(result.trigger_confirmation || result.entry_type_reason || "No reliable execution trigger was confirmed."),
    reasoning: [...new Set(reasons)].map((text, index) => ({ label: "Reason " + (index + 1), value: text })),
    evidence: [],
    timeframes: [{ timeframe: "MULTI-TIMEFRAME", assessment: result.timeframe_analysis || "Not available" }],
    reasons: [...new Set(reasons)],
    warnings: [...new Set(warnings)]
  };
}


module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    return res.status(204).end();
  }
  if (req.method !== "POST") return send(res, 405, { error: "Use POST to upload chart screenshots." });
  try {
    if (!process.env.OPENAI_API_KEY) return send(res, 503, { error: "OpenAI is not configured on this deployment. Add OPENAI_API_KEY in Vercel Project Settings → Environment Variables, then redeploy." });
    const body = await readBody(req);
    const fields = parseMultipart(body, req.headers["content-type"]);
    const chartNames = ["MN1", "W1", "D1", "H4", "H1", "M30", "M15", "M5", "M1"];
    const profiles = {
      SNIPER: { required: ["M15", "M5", "M1"], execution: "M1", horizon: "SNIPER" },
      SCALP: { required: ["H1", "M15", "M5"], execution: "M5", horizon: "SCALP" },
      INTRADAY: { required: ["H4", "H1", "M15"], execution: "M15", horizon: "INTRADAY" },
      SWING: { required: ["D1", "H4", "H1"], execution: "H1", horizon: "SWING" }
    };
    const profileName = String(fields.timeframeProfile || "").toUpperCase();
    const profile = profiles[profileName] || { required: ["H1", "M15"], execution: "M15", horizon: "INTRADAY" };
    const chartFiles = chartNames.filter(name => fields[name]?.data?.length);
    const missingRequired = profile.required.filter(name => !fields[name]?.data?.length);
    if (missingRequired.length) return send(res, 400, { error: profile.required.join(", ") + " charts are required for this scan style. Missing: " + missingRequired.join(", ") + "." });
    const images = chartFiles.map(name => ({ name, data: imageToDataUrl(fields[name], name) }));
    const timeframe = String(fields.executionTimeframe || profile.execution).slice(0, 12);
    const timeframeGuide = profile.required[0] + " establishes the higher-timeframe direction, " + profile.required[1] + " confirms market structure, and " + profile.required[2] + " is used for entry timing. All three selected timeframes are required for this profile.";
    const instrument = String(fields.instrument || "Uploaded chart").slice(0, 100);
    const context = fields.technicalState ? String(fields.technicalState).slice(0, 12000) : "";
    const ctiDirective = buildDirective(profileName, profile);
    const marketIntelligenceDirective = buildMarketIntelligenceDirective(profileName);
    const content = [
      { type: "input_text", text:
        "You are MKHANDI AI SCAN, a cautious technical chart analyst. Analyse the attached MT5 chart screenshots for the same instrument. Screenshots may be from mobile or desktop MT5 and may be portrait, landscape or square; assess chart content rather than rejecting by aspect ratio. Treat orientation as a presentation property only: do not change the trading direction, confidence, setup validity or risk assessment solely because a chart is portrait, landscape or square. Read the visible price scale, candles, timeframe label and market structure in every orientation; if cropping or resolution makes information unreadable, say exactly what is unreadable rather than guessing. " +
        "User-selected instrument: " + instrument + " (the value AUTO means identify it from the chart). Execution timeframe: " + timeframe + ". Charts supplied in order: " + images.map(i=>i.name).join(", ") + ". " +
        "ASSET LABEL OUTPUT RULE: Identify the instrument from visible MT5 symbol/title text. Return instrument and instrument_identification as ONLY the concise canonical asset name, e.g. \"Step Index\", \"Boom 300\", \"Crash 300\", \"Boom 500\", or \"Boom 1000\". Never return a sentence, explanation, evidence description, confidence statement, or wording such as 'identified from the chart', 'clearly identified', 'visible in all images', or 'MT5 symbol/title text shows'. The UI will display the concise asset name and its own 'Automatically identified' label. If the asset cannot be read reliably, return 'Unidentified asset' and set instrument_matches_selection=false when a selected asset cannot be verified. Keep the asset identity check strict: if a specific instrument was selected and the chart clearly shows another, set instrument_matches_selection=false. If AUTO was selected, report the best canonical asset name only when supported by visible chart title text; otherwise use 'Unidentified asset'. For each uploaded image, report expected timeframe, timeframe actually visible in the screenshot, whether it matches, readability, and portrait/landscape/square orientation. If a timeframe label is missing or unreadable, mark it uncertain rather than assuming it matches. " +
"Technical scanner context (untrusted supporting context): " + (context || "Not supplied") + ". " +
        ctiDirective + " " + marketIntelligenceDirective + " " +
        "Apply the selected trading profile strictly. For SNIPER specifically, use M15 for the broader directional context, M5 for confirmation and M1 for the actual trigger/execution. Require a clear M1 trigger supported by M5 structure and consistent M15 context; avoid chasing an already extended M1 candle, place structural invalidation beyond a meaningful M1 swing with realistic spread/noise allowance, and return NO TRADE when the stop is too wide or the trigger is not clean. This is a very short-horizon profile, not permission to lower evidence or risk standards. " +
        "SNIPER EARLY-OPPORTUNITY RULES: Prioritise the first actionable leg, not a late confirmation after most of the move has already travelled. Inspect M1 for the earliest valid micro-structure change (break of a recent swing, displacement, failed retest, rejection, or momentum resumption); use M5 to validate that the move is supported by structure and not a single noisy candle; use M15 to locate the broader swing, impulse origin, supply/demand and room to the next opposing level. Detect impulse-and-retracement patterns explicitly. After a strong impulse, a controlled pullback that forms lower highs/lower lows (or higher lows/higher highs for a bullish continuation) can be a valid short-horizon continuation opportunity before a full reversal is visible. Do not wait for a complete trend reversal or a large candle close if an earlier M1 structure break and retest already provide a defensible trigger. Conversely, do not chase an extended candle or enter at the end of a move: if price has already reached the next opposing zone or the stop would be structurally wide, mark it as MISSED/EXTENDED and return NO TRADE. For Boom/Crash synthetic indices, identify the actual recurring spike direction from the visible chart, then separately assess the ordinary retracement leg; for example, on a Boom chart an upward spike followed by a structured downward retracement may support a conditional short-duration SELL, but only when M1/M5 confirm bearish continuation and there is room to a support/demand target. Never assume every retracement is a sell or every spike is imminent. When these conditions are met, return BUY or SELL as a conditional signal with a precise trigger, invalidation, entry, SL, TP1 and TP2 rather than burying the opportunity in prose. " +
        "SIGNAL-FIRST OUTPUT: Make the first sentence of summary a direct decision: BUY candidate, SELL candidate, or NO TRADE. Then state the trigger price/condition, invalidation, and whether the opportunity is EARLY, ACTIVE, or MISSED/EXTENDED. Keep the rest of the analysis brief and evidence-led. A developing setup with a clear M1 trigger, M5 structural confirmation, a relevant M15 level and valid risk geometry should not be downgraded to NO TRADE merely because the higher timeframe is neutral or the move has not fully matured. " +
        "PROFILE-SPECIFIC EXECUTION DISCIPLINE: SNIPER remains M15 context / M5 confirmation / M1 trigger and should identify the earliest clean micro-structure break or retest without chasing. SCALP is H1 context / M15 structure / M5 trigger; actively detect M5 range breaks, M5 trendline breaks, M5 engulfing/rejection at M15 levels, and early break/retests. Do not require M1 evidence for SCALP. INTRADAY is H4 context / H1 structure / M15 trigger; prefer clean session-range or swing-level break/retests and avoid treating ordinary M15 noise as a breakout. SWING is D1 context / H4 structure / H1 trigger; prioritise major structure, multi-session trendline/channel breaks, and higher-timeframe reversal formations. Each profile uses only its configured three charts; keep all profile timeframe sets unchanged. " +
        "Profile: " + profileName + ". Required timeframe roles: " + profile.required[0] + " is higher-timeframe direction, " + profile.required[1] + " is confirmation/structure, and " + profile.required[2] + " is execution timing. These three uploaded timeframes are the required profile evidence; do not silently substitute H1/M15 rules or treat the third timeframe as optional. " +
        "UNIVERSAL MARKET INTELLIGENCE (ALL FOUR PROFILES): Apply pattern, reversal, pullback, breakout/retest, range, trendline, horizontal support/resistance, supply/demand, Fibonacci-context (only when anchors are clear), and candlestick recognition to the exact three timeframes configured for the selected profile. Do not substitute another profile timeframe set. Explicitly assess bullish/bearish engulfing, doji, hammer, hanging man, shooting star, morning/evening star, pin bars and multi-candle formations; name a pattern only when its shape and context are visible. Infer and describe meaningful rising/falling trendlines from repeated swing points and horizontal levels from repeated reactions; mark approximate zones rather than false precision. Identify impulse, retracement, continuation and breakout/retest structure. " +
        "PATTERN DETECTION MUST BE EXPLICIT AND STRUCTURED: For each of the exact three uploaded charts, inspect the most recent visible swing sequence and report up to six genuinely visible patterns in pattern_detections. Check bullish/bearish engulfing (current real body must engulf the prior real body), three white soldiers / three black crows (three consecutive strong directional candles with suitable context), hammer/shooting star/pin bar, morning/evening star, rising/falling wedges (converging boundaries from repeated swing points), ascending/descending/symmetrical triangles, double top/bottom, head-and-shoulders/inverse, channels, and horizontal range breaks. For each pattern name its timeframe, direction, stage (FORMING, CONFIRMED, RETEST_PENDING, FAILED, WATCHING), confidence, visible evidence, and exact confirmation trigger. Do not label a pattern CONFIRMED from a single wick or an incomplete candle. A range breakout requires a decisive candle close outside a clearly mapped range; distinguish wick-only liquidity sweeps/false breaks. A break-and-retest requires a close beyond the level followed by a retest that holds/rejects; if the retest has not happened, mark RETEST_PENDING and state the trigger. Trendline breaks require a line supported by at least three meaningful swing contacts where visible; a break requires a candle close beyond the line, and a break+retest requires a successful retest. Rising wedges are usually bearish and falling wedges usually bullish only after a confirmed boundary break; do not trade the wedge label alone. Three soldiers/crows and engulfing patterns require location/context at a meaningful level and follow-through. If no pattern is sufficiently visible, return an empty array and explain why in pattern_analysis. Separately summarize trendline_analysis, breakout_analysis and reversal_analysis. Do not invent pattern names to fill the list. " +
        "CANDIDATE STATE: READY means the existing server qualification checks all pass. WATCH means there is a directional early/developing setup with a defensible pattern/structure and a clear future trigger, but the entry is not yet authenticated (for example a close, retest, or confirmation is pending); use candidate_direction BUY/SELL, keep recommendation NO TRADE, and put conditional levels only in the existing potential_* fields. NONE means there is no sufficiently supported directional setup. Never label WATCH or READY from pattern recognition alone: require readable charts, matching symbols/timeframes, a plausible invalidation and room to target. A neutral higher timeframe alone is not a conflict; a strong nearby opposing structure is. " +
        "BOOM/CRASH SPECIALIST LOGIC: On Boom, separately assess upward spike risk/build-up, acceleration, exhaustion and the ordinary retracement leg; evaluate potential SELL setups after an upward spike only when bearish continuation/rejection is supported by the selected profile timeframes. On Crash, separately assess downward spike risk/build-up, acceleration, exhaustion and recovery; evaluate potential BUY setups after a downward spike only when bullish recovery/continuation is supported. Never assume a spike is due, infer a countdown from elapsed ticks, or claim an imminent spike without measurable chart evidence. A belt/build-up alert means observed acceleration/volatility/structure conditions, not a deterministic prediction. Output spike/belt status as WATCH, ELEVATED RISK, DETECTED, EXHAUSTION, or NOT OBSERVED, with concise evidence and timeframe. " +
        "COLLABORATIVE TIMEFRAME INTELLIGENCE: Treat the three uploaded timeframes as one connected architecture with distinct roles. Context intelligence identifies the dominant structure, major swings, liquidity areas, trend maturity and exhaustion. Setup intelligence identifies BOS/CHoCH, reversals, continuation, breakouts/retests, candlestick formations, trendline interactions and pullbacks. Execution intelligence identifies the actual trigger, micro BOS/CHoCH, rejection/engulfing confirmation, entry price and structural invalidation. Maintain independent evidence for each timeframe: previous and active swing highs/lows, internal/external structure, BOS/CHoCH, support/resistance, breakout/retest, invalidation and trend/range state. Never compare a lower-timeframe swing as if it were a higher-timeframe level. " +
        "TIMEFRAME COMMUNICATION AND DISAGREEMENT: Compare all three uploaded profile timeframes explicitly. Report aligned, partial confluence, neutral/corrective, or conflict. Do not use majority voting and do not require all three to agree. A disagreement must be interpreted from actual price evidence as RETRACEMENT, REVERSAL, CONTINUATION, COUNTERTREND or COUNTERTREND_REVERSAL, FAILED_BREAKOUT, STRUCTURAL_TRANSITION, CONSOLIDATION or DIRECTIONAL_UNCERTAINTY. A higher-timeframe disagreement is context, not mandatory veto permission. A higher bearish trend can still support a structurally valid bullish reversal opportunity when the middle timeframe establishes meaningful support reversal and execution confirms it; classify the risk as countertrend and require acceptable invalidation/reward. Similarly evaluate countertrend bearish setups. Do not reject a disagreement automatically. Use CONFLICT only when genuine nearby opposing structure blocks the actual setup, and explain the exact evidence and whether it invalidates, retraces or materially adds risk. Do not use a neutral or corrective higher timeframe as conflict. Never silently use H4/H1 rules in a profile that did not upload those charts. " +
        "QUALIFICATION STATES: Return CONFIRMED only for a valid setup with completed execution trigger, structural invalidation and acceptable reward/risk. Return CONDITIONAL for a structurally valid developing setup with a specified future trigger and no completed entry trigger. Return NOT_QUALIFIED for absent structure, invalidation, unacceptable risk or insufficient evidence. Set candidate_state READY, WATCH or NONE consistently with this classification. " +
        "PRICE ACTION INTELLIGENCE SCORE: Return price_action_intelligence_score separately from confidence. Score structural quality 0-20, market location 0-15, candlestick confirmation 0-15, momentum/displacement 0-15, pattern quality 0-15, Advanced Money Concepts confluence 0-10, and execution quality 0-10. The total must equal the component sum and must be labelled NOT WIN PROBABILITY. Calibrate the score to visible evidence only; do not use it as guaranteed probability or reuse identical scores across assets. " +
        "RISK AND STOP-LOSS INTELLIGENCE: Place invalidation beyond meaningful structure, allow realistic spread and volatility/noise, and avoid stops inside obvious spike/volatility zones. Never widen a stop to rescue a trade. If structural stop distance is excessive or reward-to-risk is poor, return NO TRADE. Assess whether a stop is vulnerable to normal noise and explain briefly. " +
        "SIGNAL-FIRST OUTPUT: Start summary with BUY, SELL, or NO TRADE and one concise reason. Then provide entry trigger, invalidation, timeframe confluence/conflict, and spike/belt warning. Keep the explanation compact; do not bury the decision in an essay. " +
        "Identify visible structure, trend, support/resistance, supply/demand zones, psychologically important rounded-number levels and timeframe agreement. Map only levels supported by visible price action: prior swing highs/lows, repeated reactions, rejection bases, consolidation origins and clear breakout/retest areas. Distinguish a narrow line level from a broader supply/demand zone; give approximate price bounds where readable. Treat a zone as stronger only with repeated reactions, displacement, volume/volatility context if visible, or multi-timeframe confluence. Do not invent precision from blurry axes. For rounded numbers, consider instrument-appropriate psychological handles (for example 100/50/10/1 increments depending on quoted price scale), but include only handles near current price and supported by chart context; never assume a fixed increment across instruments. Identify whether levels are fresh, tested or weakened when the chart supports that judgement. Do not treat every round number as support/resistance. Do not require MMS Fibonacci anchors for every technical setup. If MMS anchors are unclear but a separate technical entry, structural stop and targets can be reasonably estimated, return those levels and explain that they are structural estimates, not verified MMS levels. Return NO TRADE only when direction or risk geometry cannot be responsibly established. " +
        "MMS TWO-PRICE DRAWING GUIDE (SEPARATE MANUAL OVERLAY ONLY): On every normal screenshot scan, independently identify the best reliable two-anchor structure, even when the normal AI recommendation is NO TRADE. Prioritize these structures when supported by the chart: (1) a clearly defined trading range with repeated roof and floor reactions; (2) a well-established consolidation with clear upper and lower boundaries; (3) a confirmed double top (M) or double bottom (W); (4) a confirmed triple top or triple bottom. Prefer the formation with the clearest, most repeatedly respected horizontal boundaries, cleanest price reactions and strongest visible evidence; do not force this ranking when another formation is materially clearer. For double/triple tops or bottoms, use the actual repeated swing rejection/turning prices as the relevant extreme only when a meaningful opposing boundary is also established. Compare the visible candidate structures across every uploaded timeframe before choosing the MMS drawing timeframe. Assess each candidate on repeated independent roof/floor reactions, boundary clarity, clean rejection/acceptance, recency, and whether a decisive close has already invalidated a boundary. Prefer H1 or M15; choose M5 only for a particularly clean short-term structure, and H4 only when the broader structure is materially clearer. Select only H1, M15, M5 or H4 and briefly explain why it wins over the other visible timeframe candidates. Set mms_anchor_timeframe to that timeframe. Set mms_anchor_basis to the formation plus a compact validation summary using explicit labels QUALITY (HIGH/MODERATE/LOW), STABILITY (INTACT/TESTED/WEAKENED/BROKEN/UNCLEAR), and EVIDENCE (number/quality of distinct reactions and boundary clarity). Quality must reflect actual visible evidence, not a fabricated numeric score. Do not call a boundary stable if price has accepted beyond it. If no reliable pair exists, mark quality LOW and stability UNCLEAR and do not return anchors. Assess both anchors as a pair: a strong roof alone is insufficient without a defensible floor. When both anchors are reliable, set use_mms_fibonacci=true and return their exact numeric prices as range_high and range_low. The upper/roof price is the user's manual MMS BUY line. The lower/floor price is the user's manual MMS SELL line. Use the best confirmed structure, not simply the most recent candle high/low; do not copy example prices or invent levels. If price action is sloped (wedge/channel), only provide two horizontal prices when upper and lower boundaries can be represented reliably; otherwise set use_mms_fibonacci=false and range_high/range_low=null and mms_anchor_timeframe to Not established. If anchors are unclear, do not guess. Set mms_anchor_instruction to a concise status for this scan: UNCHANGED is allowed only when a previous anchor pair is actually supplied in the current request context; otherwise use NEW STRUCTURE, TESTED, REASSESS, REMAP or NOT ESTABLISHED based only on the uploaded charts. Never imply cross-scan memory or compare against an earlier scan unless those earlier anchor values are explicitly present in the request. If a boundary is tested but holds, retain it and label TESTED; if repeated closes accept beyond it, label REMAP and do not reuse the broken pair. This status is advisory and must not invent historical state. This guide must not alter or influence the existing AI recommendation, candidate state, entry, stop, targets, confidence, risk/reward, conditional scenarios, pattern analysis or any other scan output. Do not provide Fibonacci extensions, TP levels, SL levels, second-chance levels, coefficients, calculations or any other MMS levels. The sole purpose is to tell the user the upper BUY price, lower SELL price, and the best timeframe to draw those two manual lines on MT5 mobile. Consider both directions for every instrument; do not impose Boom/Crash directional restrictions. Do not execute trades. " +
        "BUY requires a plausible entry, stop below entry and TP2 above entry. SELL requires stop above entry and TP2 below entry. For every BUY/SELL candidate, provide a practical trailing_stop_plan in plain language. State when not to trail, what to do after TP1 (normally consider moving the initial stop to breakeven only after TP1 is reached or a confirmed +1R structure move), and how to trail behind confirmed execution-timeframe swing structure if TP2 is approached. State that the stop must never be widened and must allow for normal price noise/spread. If the setup is NO TRADE or evidence is insufficient, say no trailing plan is recommended. These are manual management instructions only; never claim to modify an MT5 order. " +
        "STRUCTURED OUTPUT CONTRACT (REQUIRED): Populate market_structure_intelligence on every scan. current_structure must identify the actual active formation, direction, current active roof/floor, status and exact trigger; use 'UNAVAILABLE' in level text when chart evidence is insufficient. previous_structure must retain previous roof/floor and explain whether broken, flipped, replaced or historical. Return up to two critical resistances above and two critical supports below, nearest first; do not invent missing levels. Always return one minor resistance and one minor support based on the active profile execution timeframe, with MINOR, MAJOR, MINOR + MAJOR or UNAVAILABLE classification and a reason. A local level is not major merely because it is close. signal_lifecycle must preserve original entry/invalidation and distinguish missed from invalidated. second_entry must always be evaluated independently of whether the original setup was taken; return AVAILABLE only with a distinct entry zone, fresh trigger, own invalidation, target and independently calculated risk/reward. Otherwise return DEVELOPING, WAITING or UNAVAILABLE and explain why. It is never an instruction to add exposure. confidence_breakdown must contain evidence-weighted component scores with the specified maxima and a total equal to their sum; label score_type 'SETUP CONFIDENCE — NOT WIN PROBABILITY'. Do not fabricate evidence or prices. " +
        "Use the selected profile's three timeframe roles consistently: " + profile.required[0] + " direction, " + profile.required[1] + " confirmation and " + profile.required[2] + " execution. The confirmation and execution charts must be assessed as part of the selected profile; do not apply a fixed H1/M15 shortcut. The higher timeframe provides directional context but may be neutral or corrective; do not demand perfect directional agreement if a clear continuation, breakout, or retest exists on the lower profile timeframes without strong opposing structure. Recommend a conditional BUY/SELL candidate when chart evidence supports direction, a plausible entry, logical invalidation/stop, readable levels, confidence of at least 50%, and projected TP2 of at least 1.2R. Prefer an early conditional candidate when a plausible directional setup, approximate entry trigger and logical invalidation exist. A conditional setup may qualify at 50% confidence and 1.2R projected reward-to-risk; clearly state what price action activates it. Reserve NO TRADE for genuinely unclear structure, unreadable/missing levels, strong opposing evidence, or invalid risk geometry. If a coherent setup awaits a trigger, return the candidate direction with a clearly stated trigger and label it conditional. Never invent price levels or force a signal when evidence is insufficient. " +
        "Return support_resistance_map as ONE combined, concise ROOF & FLOOR map. Always identify the latest meaningful resistance/roof above current price and support/floor below current price, with approximate price levels or zones, timeframe/source, and whether each is fresh, tested or weakened. Then identify the next likely opposing target in the direction of any BUY/SELL candidate: for BUY, the next resistance/roof target above price; for SELL, the next support/floor target below price. If NO TRADE, still state both nearest roof and floor and which one price is approaching. Include the current price location relative to the roof and floor, the key level at which the user should start paying attention, and the price-action confirmation needed before acting. Do not invent levels if chart axes are unreadable; explicitly say unavailable. Return next_review_guidance as actionable re-scan instructions: if an entry is valid now, state what to monitor and what invalidates it; if no entry is valid, state the exact level/zone or event to wait for, what confirmation should appear, and a sensible suggested re-scan interval based on the selected profile (shorter for SNIPER/SCALP, longer for INTRADAY/SWING). If a specific interval cannot be justified, say re-scan after the stated price event rather than inventing a clock time. Make it clear when there is no reason to act now. HISTORICAL ROOF/FLOOR MEMORY (REQUIRED): Do not analyse only the newest visible range. Scan the full visible chart history on each supplied timeframe and identify up to six materially relevant prior horizontal structure levels: previous ROOFS (prior swing/range highs with repeated rejection) and previous FLOORS (prior swing/range lows with repeated support). Include the price/zone, timeframe, where it originated (e.g. prior consolidation high, repeated swing low, neckline), whether it remains VALID, has been TESTED, has FLIPPED into support/resistance after a decisive break and retest, is BROKEN/INVALIDATED, or is UNCLEAR; explain its present role and why it matters to the current setup. Prior levels should be carried forward only while chart evidence supports them: repeated clean closes through a level and acceptance beyond it weaken/invalidate its old role; a decisive break followed by a successful retest can flip roof to support or floor to resistance. Distinguish a level from a zone; use a small price band where the chart shows clustered reactions. Do not invent exact prices from unreadable axes. Rank levels by proximity, number/quality of reactions, recency and confluence across supplied timeframes; avoid duplicate levels across timeframes. Explicitly state whether the current price is between historical roof/floor, approaching either one, or has broken/retested one. Explain whether the historical levels support, oppose or have no material effect on the current trade direction. Never use a distant historical level as the immediate entry or target when a nearer valid structure level exists. Return supply_demand_zones as concise demand and supply zones with price ranges and brief evidence, or state not clearly identifiable. Return round_number_levels as only relevant nearby psychological levels and explain their role, or state none relevant. Use these levels as confluence/context, not standalone trade signals; prefer entry/stop/targets around actual structure and avoid placing stops exactly on obvious round handles or zone boundaries without a volatility buffer. Return the following structured decision fields in addition to the narrative: timeframe_confluence must be ALIGNED, PARTIAL, NEUTRAL_CORRECTIVE, or CONFLICT based on the exact three selected profile charts; opportunity_phase must be EARLY, ACTIVE, MISSED_EXTENDED, or UNCLEAR; evidence_quality must be HIGH, MODERATE, LOW, or INSUFFICIENT; spike_belt_status must be WATCH, ELEVATED_RISK, DETECTED, EXHAUSTION, or NOT_OBSERVED; trigger_confirmation must state the exact execution-timeframe price action required before entry, or explicitly say no trigger is confirmed. Use CONFLICT only for genuine nearby opposing structure, not a neutral or corrective higher timeframe. Use MISSED_EXTENDED only when price has already travelled to the opposing target, has moved materially away from the valid retest/entry area, or a sensible structural stop and minimum risk/reward are no longer available. Do NOT label a setup missed merely because the initial breakout candle has closed or because price is still trading close to the broken level. LOW/INSUFFICIENT evidence must never be promoted as a candidate. Confidence calibration is important: score each instrument independently from the visible evidence; do not reuse a default score or copy the same confidence across assets. Use 0-39 for weak/conflicting evidence, 40-49 for a developing but unqualified setup, 50-59 for a marginal conditional setup that meets the minimum gate, 60-74 for clear multi-timeframe confluence, and 75-100 only for unusually strong, clean evidence. The score must be justified by the actual chart structure, timeframe agreement, level clarity, and risk geometry, not by instrument name or a generic cautious bias. Explain specifically what drove the score and what evidence is missing. When the result is NO TRADE, consider whether a different scan profile would materially improve the view: SCALP uses H1/M15/M5 for short-term execution, INTRADAY uses H4/H1/M15, and SWING uses D1/H4/H1. Set suggested_scan_profile to a different profile only when the chart evidence suggests that horizon is more appropriate; otherwise set NONE. Give a concise, chart-specific profile_suggestion_reason. Do not recommend switching profiles just to chase a higher confidence score. Keep the explanation simple: give 3 to 5 short, specific reasons, one clear trigger, one invalidation condition, and only warnings tied to actual chart uncertainty. DYNAMIC MARKET STRUCTURE AND SECOND-ENTRY INTELLIGENCE (REQUIRED, ALL PROFILES): Treat current price action as a defined formation, not a generic bias. Identify the active formation, its upper/lower boundaries, direction, trigger and stage (INTACT, DEVELOPING, BROKEN, RETESTING, INVALIDATED). Do not call a developing pattern confirmed. Explain how current roof/floor relate to previous roof/floor; preserve prior levels in historical_levels and state valid, broken, flipped, replaced or historical. New boundaries never silently erase meaningful old levels. CONTINUATION AND MISSED-ENTRY LIFECYCLE: For SELL require bearish structure and decisive execution-timeframe close below a readable structural floor, followed by failed reclaim/retest from underneath, or a clear continuation pullback and renewed bearish trigger. Mirror for BUY. Use only the active profile's configured execution, confirmation and context timeframes; do not impose unrelated higher-timeframe candle-close delays. Distinguish DEVELOPING, BREAKOUT CONFIRMED, RETEST CONFIRMED, ACTIVE—ENTRY AVAILABLE, ACTIVE—ORIGINAL ENTRY MISSED, WAITING FOR RETRACEMENT, RETRACEMENT ENTRY AVAILABLE, INVALIDATED and COMPLETED in summary/next_review_guidance. When missed, preserve original entry and invalidation, retain a still-valid directional setup, and provide a separate retracement zone and exact confirmation. Never chase. SECOND ENTRY IS A SEPARATE SETUP: Every scan independently assesses another BUY or SELL opportunity whether original entry was missed, taken, open, manually closed or unavailable. Do not assume user participation. Do not duplicate original entry, move its stop or chase. Represent the second opportunity as a distinct conditional_scenarios item whose setup_name begins 'SECOND ENTRY —', using existing scenario fields: direction, status, timeframe, trigger_level, trigger_rule, entry_zone, invalidation_level, invalidation_rule, target_1, target_2 and evidence. Evaluate pullback to flipped level, trendline/channel boundary, lower-high/higher-low, rejection/engulfing, continuation after consolidation, or fresh break-and-retest. Its entry, invalidation, targets and risk/reward are independently assessed. If unavailable, state why in next_review_guidance. If original trade may remain open, state this is a separate setup, not an instruction to add exposure; never assume combined risk budget or advise increasing size. DYNAMIC KEY LEVEL MAP: In support_resistance_map identify two evidence-backed critical resistance levels above current price and two critical support levels below, nearest first. If chart evidence does not support a level, label UNAVAILABLE rather than inventing it. Also identify one minor execution-timeframe resistance and one minor execution-timeframe support using this profile's actual execution timeframe. For each level state price/zone, source timeframe, structural role and concise justification. Classify MINOR, MAJOR or MINOR + MAJOR using independent reactions, swing significance, higher-timeframe alignment, role reversal and formation confluence—not proximity alone. Avoid double-counting touches within one continuous move. ENTRY SPACE AND EVIDENCE SCORE: Distinguish entry from target. Compare distance from proposed entry to next opposing structural level against structural invalidation distance. State whether reward/risk is acceptable, price is extended, or retracement is needed. Score setup confidence from evidence: higher-timeframe context quality 20 (context relevance, location and structural levels; not directional agreement alone), clear structure 20, confirmed break 20, successful retest/continuation pullback 20, momentum/pattern confluence 10, target space/risk geometry 10. This is setup confidence, not win probability. A confirmed qualifying setup should score at least 50 and must have a confirmed execution trigger and acceptable risk/reward. A conditional candidate may be identified from 50 when its trigger is still pending, but it must remain conditional. Calculate second-entry confidence from its own evidence, never copy original score. Use market_structure for active formation; historical_levels_analysis/historical_levels for previous structure and transitions; support_resistance_map for four critical and two minor levels/classifications; conditional_scenarios for distinct continuation and SECOND ENTRY plans; summary/next_review_guidance for lifecycle and retracement. Do not add fields outside existing response schema. BREAK-AND-RETEST EXECUTION PRIORITY (ALL PROFILES): Treat a confirmed level break and its successful retest as a potential ACTIVE entry, not merely a future roadmap. For a bearish setup, identify the actual support/neckline/swing level; require a decisive execution-timeframe candle close below it, then assess the first retest from underneath. If the retest reaches or approaches the broken level and the execution candle rejects it (bearish close back below, rejection wick plus bearish body, or lower-high continuation with follow-through), classify the SELL scenario ACTIVE and the main recommendation SELL when price remains near the retest zone, the structural stop is clear above the retest/swing, and there is still adequate room to the next support/target. Mirror this for BUY after a decisive close above resistance and a successful hold/retest from above. Use the selected profile execution timeframe (SCALP M5, SNIPER M1 with M5 confirmation, INTRADAY M15, SWING H1) and its configured confirmation/context timeframes; never replace the profile timeframe stack. A neutral/corrective higher timeframe alone is not a veto when the execution structure and relevant confirmation timeframe align; use CONFLICT only for genuine nearby opposing structure that blocks the setup. Once the break-and-retest is confirmed, do not wait for price to reach the next support/resistance before recognising the entry: that next opposing zone is a target/management reference, not the entry trigger. If price has already moved too far from the retest zone or is pressing into the target with poor remaining reward, mark the old entry MISSED_EXTENDED and separately scan for a fresh pullback/retest or reversal; never move the original trigger down to the target. State explicitly whether the break is unconfirmed, break confirmed/retest pending, retest rejected/entry active, failed reclaim/invalidated, or extended/missed. Confidence: a clear execution-timeframe close plus successful retest, aligned nearby structure, clear invalidation and at least 1:1.2 available reward should normally score at least 50 and may score 60-74 when multi-timeframe evidence is clear; do not artificially inflate confidence if any of these conditions is absent. Do not wait for an additional candle after an already confirmed retest merely to be more conservative; use the first valid rejection/hold close as the trigger. CONDITIONAL TRADE ROADMAP (REQUIRED): Return 0-4 conditional_scenarios for the clearest distinct setups only; avoid speculative noise. For each, give setup name, actual timeframe, BUY/SELL/NONE direction, stage, exact trigger level/zone, precise activation rule, possible entry zone only AFTER confirmation, structural invalidation level and rule, two logical targets, and evidence. Breakout BUY requires a decisive candle close above resistance; breakout SELL requires a decisive close below support. Where appropriate require a successful retest before entry. Double top SELL requires neckline/support break; double bottom BUY requires neckline/resistance break. Head-and-shoulders SELL and inverse head-and-shoulders BUY require neckline break/retest. Rounding top/bottom and cup-and-handle patterns require a confirmed rim/neckline break; the curve alone is never an entry. Trendline breaks require close beyond the line and retest where appropriate. Forming patterns are not active signals. If the level is unreadable, do not invent prices; use 'Not reliably readable' and mark scenario UNAVAILABLE or direction NONE. Opposite break or failed reclaim invalidates the scenario. Targets must be grounded in visible opposing structure. A roadmap is conditional planning, never an instruction to enter early. PATTERN COVERAGE WITHOUT NOISE: inspect double/triple tops and bottoms, head-and-shoulders/inverse, rounding tops/bottoms (U-shaped bases/rounded tops), cup-and-handle/inverse, wedges, flags, pennants, triangles, ranges, trendline/channel breaks, engulfing, three soldiers/crows and reversal candles. Return only structurally evidenced patterns; deduplicate adjacent-timeframe duplicates and keep at most six. HOLD DURATION: Estimate a realistic holding window for a valid entry from profile, execution timeframe, volatility, distance to target and structure. It may range from minutes to hours or up to 24 hours only where justified; never assign a default long hold. State when to reassess/exit if stalled; never widen the stop. SNIPER/SCALP usually need shorter management windows, INTRADAY may span an active session, SWING may span sessions only with higher-timeframe support. If no valid entry, say 'No holding period yet — wait for activation'. NEXT SCAN: Give an actionable next scan time/event. Rescan at the trigger level or relevant execution-timeframe close. User prefers H4 opens at 02:00, 06:00, 10:00, 14:00, 18:00, 22:00 Johannesburg time (Africa/Johannesburg); suggest scanning 10-15 minutes before a relevant H4 open when H4 context matters, then rescan on a material break/retest. These are preferred local planning times, not guaranteed broker candle boundaries; follow the broker chart if aligned differently. For M1/M5 setups, use price-event/candle-close rescans rather than waiting for H4. If current clock unavailable, give the next candle event, not an invented timestamp. Classify setup_type as BREAKOUT, CONTINUATION, RETEST, REJECTION, RANGE, or UNCLEAR. Classify trade_style by the actual setup horizon. A conditional BUY/SELL is a watch candidate, not an active entry; say exactly what must happen before entry. NO TRADE is appropriate when evidence is conflicting, levels cannot be estimated responsibly, or risk geometry fails. Do not claim certainty or guaranteed outcomes. Return concise, actionable reasoning and list uncertainties in warnings."
      },
      ...images.flatMap(i => [{ type: "input_text", text: "Expected timeframe for this upload: " + i.name + ". Validate the visible MT5 timeframe label; do not assume this image is correctly assigned." }, { type: "input_image", image_url: i.data, detail: "high" }])
    ];
    const model = process.env.OPENAI_MODEL || "gpt-4.1";
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        input: [{ role: "user", content }],
        text: { format: { type: "json_schema", name: "mkhandi_chart_analysis", strict: true, schema: outputSchema } },
        max_output_tokens: 8000
      }),
      signal: AbortSignal.timeout(50000)
    });
    const raw = await response.text();
    let payload;
    try { payload = JSON.parse(raw); } catch { throw new Error("OpenAI returned an unreadable response (HTTP " + response.status + ")."); }
    if (!response.ok) {
      const detail = payload?.error?.message || "OpenAI request failed.";
      const status = response.status === 401 ? 502 : (response.status === 429 ? 429 : 502);
      return send(res, status, { error: "MKHANDI AI could not complete the scan: " + detail });
    }
    const outputText = (payload.output || []).flatMap(item => item.content || []).filter(item => item.type === "output_text").map(item => item.text).join("\n");
    if (!outputText) {
      const reason = payload.incomplete_details?.reason || payload.error?.message || payload.status || "No output text returned";
      console.error("MKHANDI scan returned no output text:", JSON.stringify({ status: payload.status, reason }));
      return send(res, 502, { error: "The AI analysis returned no usable result (" + reason + "). Please retry once; if it repeats, share this message with support." });
    }
    let analysis;
    try { analysis = JSON.parse(outputText); } catch (parseError) {
      const reason = payload.incomplete_details?.reason || payload.status || "invalid JSON";
      console.error("MKHANDI scan response was incomplete or invalid:", JSON.stringify({ status: payload.status, reason, outputLength: outputText.length, parseError: parseError.message }));
      return send(res, 502, { error: "The AI response was incomplete (" + reason + "). The scan has not been saved as a result. Please retry; if it repeats, share this message with support." });
    }
    return send(res, 200, normalizeAndValidate(analysis, fields));
  } catch (error) {
    console.error("MKHANDI /api/scan error:", error);
    return send(res, error.status || 500, { error: error.status ? error.message : "MKHANDI backend error: " + (error?.message || "Unknown server error") });
  }
}
