/**
 * Reads what a person typed into a money field (WP-C, audit I-01/I-02). Pure, no imports, tested in
 * money-input.test.ts.
 *
 * Why not `parseUnits`: it accepts "-5", and a negative amount reaches the maths and the buttons. Here a
 * field is one of three things: empty, a good amount (`value` above zero, or exactly zero), or wrong
 * (`error` holds a plain sentence and `value` is 0n). Pages show the sentence under the field and keep
 * every money button off while `error` is set.
 */

/** Largest amount a field accepts, in 6-decimal units (1,000,000,000 of the cash token). Bigger is a typo. */
export const MAX_CASH_UNITS = 10n ** 15n;

export type MoneyInput = {
  /** The amount in token units. 0n for an empty or wrong field. */
  value: bigint;
  /** Nothing typed yet (or only spaces). */
  empty: boolean;
  /** Plain words for what is wrong, never set for an empty field. */
  error?: string;
};

const NUMBER = /^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/;

/**
 * `text` is the field as typed. A "$" in front and thousands commas ("1,000") are accepted; letters,
 * signs, exponents ("1e6"), a second point and more decimals than `decimals` are not.
 */
export function readMoney(text: string, opts: { decimals?: number; max?: bigint } = {}): MoneyInput {
  const decimals = opts.decimals ?? 6;
  const max = opts.max ?? MAX_CASH_UNITS;
  const raw = text.trim().replace(/^\$/, "").trim();
  if (raw === "") return { value: 0n, empty: true };
  if (raw.startsWith("-") || raw.startsWith("+")) return { value: 0n, empty: false, error: "Enter an amount above zero." };
  if (raw.includes(",") && !/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(raw) && !/^\d+(,\d{3})*$/.test(raw))
    return { value: 0n, empty: false, error: "Use a dot for decimals, like 0.5. Commas only separate thousands, like 1,000." };
  if (!NUMBER.test(raw) || !/\d/.test(raw)) return { value: 0n, empty: false, error: "Enter a number, like 25 or 25.50." };
  const clean = raw.replace(/,/g, "");
  const [whole = "", frac = ""] = clean.split(".");
  if (frac.length > decimals) return { value: 0n, empty: false, error: `Use at most ${decimals} decimals.` };
  // Too many digits to be real: stop before BigInt work on a pasted wall of numbers.
  if (whole.replace(/^0+/, "").length > 30) return { value: 0n, empty: false, error: "That amount is too large." };
  const value = BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
  if (value > max) return { value: 0n, empty: false, error: "That amount is too large." };
  return { value, empty: false };
}

/** A whole number such as a count of buys: digits only, within `[min, max]`. Undefined when wrong or empty. */
export function readWhole(text: string, min: number, max: number): number | undefined {
  const t = text.trim();
  if (!/^\d{1,9}$/.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= max ? n : undefined;
}

/**
 * A percent field such as "12.5" (up to 2 decimals), as a number between `min` and `max`. Undefined when
 * empty or wrong. The text is kept by the caller, so "12." and "12.5" can be typed.
 */
export function readPercent(text: string, min = 0, max = 100): number | undefined {
  const t = text.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= max ? n : undefined;
}
