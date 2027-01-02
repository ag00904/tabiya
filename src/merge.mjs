// Combines progress from two devices. Pure, so it can be tested without a browser.

export const emptyState = () => ({ v: 1, cards: {}, days: {}, trials: {}, customs: {}, spots: {}, fields: {} });

/**
 * cards: most recent review wins. days and trials: highest value wins.
 * customs, spots and fields carry a timestamp `t`; the newer write wins (a null value is a deletion).
 */
export function mergeStates(a, b) {
  const out = emptyState();
  const pick = (x, y, newer) => {
    const r = { ...x };
    for (const k of Object.keys(y ?? {})) if (!(k in r) || newer(y[k], r[k])) r[k] = y[k];
    return r;
  };
  out.cards = pick(a.cards, b.cards, (y, x) => y.last > x.last);
  out.days = pick(a.days, b.days, (y, x) => y > x);
  out.trials = pick(a.trials, b.trials, (y, x) => y > x);
  out.customs = pick(a.customs, b.customs, (y, x) => y.t > x.t);
  out.spots = pick(a.spots, b.spots, (y, x) => y.t > x.t);
  out.fields = pick(a.fields, b.fields, (y, x) => y.t > x.t);
  return out;
}

/** JSON with sorted keys, so equal states compare equal. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
