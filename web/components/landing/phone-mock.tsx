import { LevelChip, StreakFlame, XpBar } from "@/components/fx/game-ui";
import { AssetIcon, Badge } from "@/components/ui";
import { levelFor, titleFor, xpFor, type GameInput } from "@/lib/game";

/** The sample wallet in the phone: six weekly SPY buys plus one NVDA buy. Under 1,000 XP so it reads the same in every locale. */
const SAMPLE_GAME: GameInput = { assetsHeld: 2, activePlans: 1, sipRuns: 6, streak: 6, vaultUsd: 540, gifts: 0, borrowed: false, earning: false };

const HOLDINGS = [
  { icon: "SPY", name: "S&P 500 ETF (SPY)", plan: "$50 every Friday", value: "$318.40" },
  { icon: "NVDA", name: "NVIDIA (NVDA)", plan: "One-time buy", value: "$221.60" },
];

/**
 * A phone-shaped picture of the app, built from the real components with sample numbers.
 * Static on purpose: nothing in here moves except the streak flame.
 */
export function PhoneMock() {
  const lvl = levelFor(xpFor(SAMPLE_GAME));
  return (
    <figure aria-label="Picture of the SaveEZ app with sample data" className="relative mx-auto w-full max-w-[320px]">
      <div className="rounded-[38px] border-2 border-outline bg-outline p-2 shadow-hard-3">
        <div className="relative overflow-hidden rounded-[30px] bg-canvas">
          {/* Notch */}
          <div aria-hidden className="absolute left-1/2 top-2 h-5 w-24 -translate-x-1/2 rounded-full bg-outline" />
          <div className="space-y-3 px-4 pb-5 pt-10">
            <div className="flex items-center justify-between gap-2">
              <LevelChip level={lvl.level} title={titleFor(lvl.level)} />
              <Badge tone="warn">Sample data</Badge>
            </div>

            <div className="rounded-[16px] border-2 border-outline bg-surface p-3.5 shadow-hard-1">
              <div className="text-[12px] font-semibold text-muted">Your vault</div>
              <div className="mt-1 font-display text-[30px] leading-none tabular-nums">
                $540<span className="text-cents">.00</span>
              </div>
              <div className="mt-1.5 text-[11.5px] font-semibold text-muted tabular-nums">You put in $500.00 over 6 weeks</div>
            </div>

            <div className="rounded-[16px] border-2 border-outline bg-surface p-3.5 shadow-hard-1">
              <StreakFlame streak={SAMPLE_GAME.streak} unit="weekly buys" />
              <XpBar className="mt-3" progress={lvl.progress} xp={lvl.xp} ceil={lvl.ceil} />
            </div>

            <ul className="divide-y divide-line-soft rounded-[16px] border-2 border-outline bg-surface px-3.5 shadow-hard-1">
              {HOLDINGS.map((h) => (
                <li key={h.icon} className="flex items-center gap-2.5 py-2.5">
                  <AssetIcon icon={h.icon} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold">{h.name}</span>
                    <span className="block truncate text-[11.5px] text-muted">{h.plan}</span>
                  </span>
                  <span className="text-[13px] font-bold tabular-nums">{h.value}</span>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between rounded-[14px] border-2 border-outline bg-brand px-3.5 py-2.5 text-on-brand shadow-hard-1">
              <span className="text-[12.5px] font-bold">Next buy</span>
              <span className="text-[12.5px] font-bold tabular-nums">Fri, 9:00</span>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
