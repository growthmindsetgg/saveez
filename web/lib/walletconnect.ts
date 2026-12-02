import { createConnector, type CreateConnectorFn } from "wagmi";
import { walletConnect } from "wagmi/connectors";
import { BRAND } from "./brand";

/**
 * WalletConnect (phone wallets, QR code), on only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set (a free
 * project id from https://cloud.reown.com). Without it nothing is added: no connector, no picker row, no
 * WalletConnect host in the Content-Security-Policy (lib/security-headers.ts), nothing loaded.
 *
 * Lazy on purpose. wagmi calls every connector's setup() when the config is created and getProvider() on
 * every page load (reconnect), and WalletConnect's getProvider loads its SDK and talks to its relay. So
 * this connector stays asleep until the person picks "WalletConnect (phone wallets)" or a WalletConnect
 * session from an earlier visit is being restored (wagmi's "recentConnectorId" is walletConnect): no
 * visitor who never chose it loads WalletConnect code or reaches a WalletConnect host. It is created in the
 * browser only (lib/wagmi.ts), never during server rendering.
 */

export { walletConnectProjectId } from "./walletconnect-env";

/** wagmi's id for the WalletConnect connector. */
export const WALLETCONNECT_ID = "walletConnect";

type Wc = ReturnType<ReturnType<typeof walletConnect>>;

/** The WalletConnect connector, asleep until chosen or restored (see the top of this file). */
export function lazyWalletConnect(projectId: string, origin: string): CreateConnectorFn {
  const create = walletConnect({
    projectId,
    showQrModal: true,
    metadata: { name: BRAND.name, description: BRAND.tagline, url: origin, icons: [`${origin}/icon.svg`] },
  });
  return createConnector((config) => {
    const c: Wc = create(config);
    let awake = false;
    const wake = async () => {
      if (!awake) awake = (await Promise.resolve(config.storage?.getItem("recentConnectorId")).catch(() => null)) === WALLETCONNECT_ID;
      return awake;
    };
    const lazy: Wc = {
      ...c,
      async setup() {
        if (await wake()) await c.setup?.call(this);
      },
      connect: (async function (this: Wc, params?: Parameters<Wc["connect"]>[0]) {
        awake = true;
        return c.connect.call(this, params);
      }) as Wc["connect"],
      async getProvider(params?: { chainId?: number }) {
        if (!(await wake())) return undefined as unknown as Awaited<ReturnType<Wc["getProvider"]>>;
        return c.getProvider.call(this, params);
      },
      async isAuthorized() {
        if (!(await wake())) return false;
        return c.isAuthorized.call(this);
      },
    };
    return lazy;
  }) as CreateConnectorFn;
}
