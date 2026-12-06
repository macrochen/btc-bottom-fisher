// Rating ladders live here only. They are shipped to the client in the payload,
// so the dashboard can never disagree with the server about where a level starts.
export const BOTTOM_LADDER = [
  { min: 6, label: '强力买入' },
  { min: 4, label: '分批定投' },
  { min: 3, label: '开始分批' },
  { min: 1, label: '保持关注' },
  { min: 0, label: '持币观望' }
];

export const TOP_LADDER = [
  { min: 4, label: '极度危险' },
  { min: 2, label: '顶部预警' },
  { min: 0, label: '安全' }
];

export function rateFromLadder(ladder: Array<{ min: number; label: string }>, count: number): string {
  for (const step of ladder) {
    if (count >= step.min) return step.label;
  }
  return ladder[ladder.length - 1].label;
}

export function calculateMA(prices: number[], periods: number): number {
  if (prices.length < periods) return 0;

  const slice = prices.slice(prices.length - periods);
  const sum = slice.reduce((a, b) => a + b, 0);
  return sum / periods;
}

export function calculateRSI(prices: number[], periods = 14): number {
  if (prices.length <= periods) return 50;

  let gains = 0;
  let losses = 0;

  // Initial average gain/loss
  for (let i = 1; i <= periods; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / periods;
  let avgLoss = losses / periods;

  // Smoothed Moving Average for subsequent periods
  for (let i = periods + 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) {
      avgGain = (avgGain * (periods - 1) + diff) / periods;
      avgLoss = (avgLoss * (periods - 1)) / periods;
    } else {
      avgGain = (avgGain * (periods - 1)) / periods;
      avgLoss = (avgLoss * (periods - 1) - diff) / periods;
    }
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - (100 / (1 + rs));
}

export function evaluateIndicators(data: {
  rsi: number;
  ma60Deviation: number;
  fearAndGreed: number;
  puellMultiple: number;
  mvrv: number | null;
  nupl: number | null;
  sopr: number | null;
  cbbi: number | null;
  ma111: number;
  ma350: number;
}) {
  let triggers = 0;
  let topWarnings = 0;

  // 1. RSI < 35 (Super oversold)
  const isRsiTriggered = data.rsi < 35;
  if (isRsiTriggered) triggers++;

  // 2. MA60 Deviation < -15% (Extreme deviation from 60d MA)
  const isMaTriggered = data.ma60Deviation < -0.15;
  if (isMaTriggered) triggers++;

  // 3. Fear and Greed < 30
  const isFearTriggered = data.fearAndGreed < 30;
  if (isFearTriggered) triggers++;

  // 4. Puell Multiple < 0.5 (Miner bottom line)
  const isPuellTriggered = data.puellMultiple < 0.5;
  if (isPuellTriggered) triggers++;

  // 5. MVRV < 1.0 (Value bottom line)
  const isMvrvTriggered = data.mvrv !== null && data.mvrv < 1.0;
  if (isMvrvTriggered) triggers++;

  // 6. NUPL < 0 (Net loss)
  const isNuplTriggered = data.nupl !== null && data.nupl < 0;
  if (isNuplTriggered) triggers++;

  // 7. SOPR < 1.0 (Selling at a loss)
  const isSoprTriggered = data.sopr !== null && data.sopr < 1.0;
  if (isSoprTriggered) triggers++;

  // --- Top Warnings ---
  const isPiCycleTop = data.ma111 > 0 && data.ma350 > 0 && data.ma111 > (data.ma350 * 2);
  if (isPiCycleTop) topWarnings++;

  const isCbbiTop = data.cbbi !== null && data.cbbi > 80;
  if (isCbbiTop) topWarnings++;
  
  const isMvrvTop = data.mvrv !== null && data.mvrv > 3.7;
  if (isMvrvTop) topWarnings++;

  const isNuplTop = data.nupl !== null && data.nupl > 0.75;
  if (isNuplTop) topWarnings++;

  const isFearTop = data.fearAndGreed > 80;
  if (isFearTop) topWarnings++;

  const isPuellTop = data.puellMultiple > 3.0;
  if (isPuellTop) topWarnings++;
  
  const isCbbiBottom = data.cbbi !== null && data.cbbi < 15;
  if (isCbbiBottom) triggers++;

  const bottomRating = rateFromLadder(BOTTOM_LADDER, triggers);
  const topRating = rateFromLadder(TOP_LADDER, topWarnings);

  return {
    triggers,
    topWarnings,
    bottomRating,
    topRating,
    details: {
      isRsiTriggered,
      isMaTriggered,
      isFearTriggered,
      isFearTop,
      isPuellTriggered,
      isPuellTop,
      isMvrvTriggered,
      isMvrvTop,
      isNuplTriggered,
      isNuplTop,
      isSoprTriggered,
      isPiCycleTop,
      isCbbiTop,
      isCbbiBottom,
    }
  };
}
