import Link from "next/link";
import { buttonClass } from "@/components/styles";
import { PageHeader } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { NETWORK_NAME } from "@/lib/network";

/** Shown on pages that need deployed contracts (or a lending market) on Robinhood Chain, before launch. */
export function LaunchingSoon({ title, what, bare = false }: { title: string; what: string; bare?: boolean }) {
  return (
    <div className={bare ? "space-y-6" : "mx-auto max-w-[1120px] space-y-6 px-4 py-6 sm:px-7"}>
      <PageHeader title={title} lead={what} />
      <section className="dots rounded-[18px] border-2 border-outline bg-surface p-6 shadow-card sm:p-8">
        <p className="font-display text-[28px] leading-none">Launching soon</p>
        <p className="mt-3 max-w-lg text-[15px] text-ink-soft">
          {BRAND.name} on {NETWORK_NAME} is launching soon. In the meantime you can browse every Robinhood stock and ETF token on Markets.
        </p>
        <Link href="/markets" className={buttonClass("primary", "md", "mt-5")}>
          See markets
        </Link>
      </section>
    </div>
  );
}
