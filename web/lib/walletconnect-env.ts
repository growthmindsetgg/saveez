/**
 * The WalletConnect project id (NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID, a free id from https://cloud.reown.com),
 * or undefined when WalletConnect is off. No imports, so next.config.ts (the Content-Security-Policy in
 * lib/security-headers.ts) and the browser (lib/walletconnect.ts) read it the same way.
 */
export function walletConnectProjectId(raw: string | undefined = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID): string | undefined {
  const v = raw?.trim();
  // Project ids are short tokens (32 hex characters today); anything else is ignored, so WalletConnect stays off.
  return v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined;
}
