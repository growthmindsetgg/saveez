import { ATTESTATION_VERSION } from "./jurisdiction.ts";

/**
 * The jurisdiction self-attestation from /start ("I am not a US person and not in a restricted
 * country"), stored per wallet in this browser. A new ATTESTATION_VERSION (new wording) asks again.
 *
 * Every transaction the browser sends is checked against it in one place: useTx and the Markets
 * useSendSteps run lib/tx-eligibility.ts right before the wallet opens, so pages need no check of
 * their own (exits such as withdraw and repay always go through). Pages may still read it for display
 * (components/app/eligibility.tsx useAttested).
 *
 * It is a self-declaration kept on the person's device, not proof: the server-side country check
 * (lib/server/geo.ts) runs next to it. No storage (private window, blocked site data) means "not
 * attested", so the person is asked again; it never fails open.
 */

export type AttestationRecord = { v: string; at: number };
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const ATTESTATION_EVENT = "saveez:attestation";
export const attestationKey = (address: string) => `saveez:jurisdiction-attest:${address.toLowerCase()}`;

function store(s?: StorageLike): StorageLike | null {
  if (s) return s;
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readAttestation(address: string | undefined, s?: StorageLike): AttestationRecord | null {
  const st = store(s);
  if (!address || !st) return null;
  try {
    const r = JSON.parse(st.getItem(attestationKey(address)) ?? "null") as AttestationRecord | null;
    return r && r.v === ATTESTATION_VERSION && typeof r.at === "number" ? r : null;
  } catch {
    return null;
  }
}

export const hasAttested = (address: string | undefined, s?: StorageLike) => readAttestation(address, s) !== null;

/** Saves the attestation for this wallet. Returns false when the browser cannot store it. */
export function saveAttestation(address: string, s?: StorageLike, now = Date.now()): boolean {
  const st = store(s);
  if (!st) return false;
  try {
    st.setItem(attestationKey(address), JSON.stringify({ v: ATTESTATION_VERSION, at: now } satisfies AttestationRecord));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(ATTESTATION_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function clearAttestation(address: string, s?: StorageLike): void {
  const st = store(s);
  try {
    st?.removeItem(attestationKey(address));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(ATTESTATION_EVENT));
  } catch {
    // nothing stored, nothing to clear
  }
}
