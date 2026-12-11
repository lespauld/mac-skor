// İddaa oranlarını olasılığa çevirme ve model ile birleştirme (tarayıcıda da çalışır).

const norm = (arr) => {
  if (!arr) return null;
  const inv = arr.map((o) => 1 / o);
  const s = inv.reduce((a, b) => a + b, 0);
  return inv.map((x) => x / s);
};

/** Bahis payı arındırılmış (orantılı normalize) piyasa olasılıkları. */
export function impliedProbs(odds) {
  if (!odds?.ms) return null;
  const ms = norm(odds.ms), kg = norm(odds.kg), iy = norm(odds.iy);
  const over = (a) => norm(a)?.[1];
  return {
    home: ms[0], draw: ms[1], away: ms[2],
    btts: kg?.[0] ?? null,
    over15: over(odds.au15) ?? null, over25: over(odds.au25) ?? null, over35: over(odds.au35) ?? null,
    ht15: over(odds.iy15) ?? null,
    iy: iy ? { home: iy[0], draw: iy[1], away: iy[2] } : null,
    margin: odds.ms.reduce((s, o) => s + 1 / o, 0) - 1,
  };
}

/**
 * Model ve piyasa olasılığını ağırlıklı ortalamayla birleştirir.
 * MARKET_WEIGHT: piyasanın ağırlığı. Bahis piyasaları genelde tek başına istatistiksel
 * modellerden daha isabetlidir; eşit ağırlık temkinli bir başlangıçtır. Oran geçmişi
 * biriktikçe geriye dönük testle ayarlanmalıdır.
 */
export const MARKET_WEIGHT = 0.5;
export function blend(model, market, w = MARKET_WEIGHT) {
  if (market == null || !Number.isFinite(market)) return model;
  return (1 - w) * model + w * market;
}
