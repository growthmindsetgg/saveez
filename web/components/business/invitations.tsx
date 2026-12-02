"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, Empty, LabelTip } from "@/components/ui";
import { BRAND } from "@/lib/brand";
import { shortAddr } from "@/lib/format";
import { refreshAll } from "@/lib/refresh";
import { answerInvite, useAccountState, useNames, type Membership } from "@/lib/useAccount";

/** Copy text to the clipboard, with a short "Copied" state. */
function useCopy() {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async (text: string) => {
    // "Copied" only when the browser really copied it (it refuses without permission or on an insecure page).
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    setCopied(ok);
    setFailed(!ok);
    setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, 2500);
  };
  return { copied, failed, copy };
}

/**
 * The person's SaveEZ ID, large, with a copy button and how to give it to an employer (Flat). Without
 * the database there is no ID, so the wallet address is shown instead (an employer can pay it directly).
 */
export function SaveEzIdCard({ uid, wallet, database }: { uid?: string; wallet?: string; database: boolean }) {
  const { copied, failed, copy } = useCopy();
  const value = uid ?? (database ? undefined : wallet);
  return (
    <div className="rounded-md bg-sunken p-4">
      <div className="text-small font-medium text-muted">
        {uid ? (
          <LabelTip label={`Your ${BRAND.name} ID`} tip="It only identifies you. Sharing it does not let anyone take money from you." />
        ) : database ? (
          `Your ${BRAND.name} ID`
        ) : (
          "Your wallet address"
        )}
      </div>
      {value ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <span className={uid ? "break-all font-mono text-title font-semibold text-ink" : "break-all font-mono text-subhead font-semibold text-ink"}>{uid ?? value}</span>
          <Button size="sm" variant="secondary" onClick={() => copy(value)} aria-live="polite">
            {copied ? "Copied" : failed ? "Could not copy. Select the text." : uid ? "Copy ID" : "Copy address"}
          </Button>
        </div>
      ) : (
        <p className="mt-1 text-small text-muted">Sign in with your wallet to see your ID.</p>
      )}
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-small text-ink-soft">
        {uid || database ? (
          <>
            <li>Send this ID to the person who runs payroll at your business (chat, email, anything works).</li>
            <li>They add you to their team on {BRAND.name} with your salary per payday.</li>
            <li>An invitation shows up here. Accept it, then claim each payday.</li>
          </>
        ) : (
          <>
            <li>
              {BRAND.name} IDs need the {BRAND.name} database, which is not connected on this site yet.
            </li>
            <li>Send your wallet address to your employer instead. They can pay it directly, no invitation needed.</li>
            <li>Claim each payday on the Payday page.</li>
          </>
        )}
      </ol>
    </div>
  );
}

/**
 * Team invitations and teams the person is on, with accept, decline and leave. Names are typed by
 * the business, so the wallet and ID that sent each one are shown too (audit W-10). Its buttons are
 * never the page's chartreuse primary (it sits on Home, /start and Payday next to other actions).
 */
export function InvitationList({ memberships, emptyText }: { memberships: Membership[]; emptyText?: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const names = useNames(memberships.map((t) => t.employer));

  if (memberships.length === 0) return emptyText ? <Empty>{emptyText}</Empty> : null;

  async function answer(employer: string, action: "accept" | "decline") {
    setBusy(employer);
    setError(undefined);
    try {
      await answerInvite(employer, action);
      await refreshAll(queryClient);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your answer.");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div>
      <ul className="divide-y divide-line">
        {memberships.map((t) => {
          const description = t.businessDescription || names.businessOf(t.employer)?.description;
          const name = t.businessName ?? names.display(t.employer);
          return (
            <li key={t.employer} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <div className="truncate text-small font-semibold text-ink">
                  {name}
                  {t.role && <span className="font-normal text-muted"> · {t.role}</span>}
                </div>
                {description && <p className="mt-0.5 text-small text-ink-soft">{description}</p>}
                <p className="mt-0.5 text-caption text-muted">
                  {t.status === "invited"
                    ? "Added you to their team. They can already pay you. If you accept, they can also see the days you check in."
                    : "You are on this team. They can see the days you check in."}
                </p>
                <p className="mt-0.5 text-caption text-muted">
                  Added by <span className="font-mono">{names.idOf(t.employer) ?? shortAddr(t.employer)}</span>
                  {names.idOf(t.employer) ? <span className="font-mono"> · {shortAddr(t.employer)}</span> : null}. Names are set by the business, not checked by {BRAND.name}.
                </p>
              </div>
              {t.status === "invited" ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={busy === t.employer} onClick={() => answer(t.employer, "accept")} aria-label={`Accept the invitation from ${name}`}>
                    {busy === t.employer ? "Saving…" : "Accept"}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy === t.employer} onClick={() => answer(t.employer, "decline")} aria-label={`Decline the invitation from ${name}`}>
                    Decline
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="ghost" disabled={busy === t.employer} onClick={() => answer(t.employer, "decline")} aria-label={`Leave ${name}`}>
                  Leave
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The Payday page's team panel: pending invitations first (with each business's name and
 * description), then the teams the person is on. Read-only "?view=" visitors never see it (`show`
 * false). With no team yet it shows the person's ID, unless `idWhenEmpty` is false (the Payday page
 * then shows the ID in its own empty state).
 */
export function PaydayTeams({ show, idWhenEmpty = true }: { show: boolean; idWhenEmpty?: boolean }) {
  const account = useAccountState();
  const session = account.session;
  if (!show || session.loading) return null;
  const memberships = account.me?.memberships ?? [];
  const pending = memberships.filter((m) => m.status === "invited");

  if (!session.configured) return null;
  if (!session.signedIn)
    return (
      <Card title="Invitations from businesses">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-lg text-small text-muted">Sign in with your wallet to see team invitations and your {BRAND.name} ID. One free signature, no transaction.</p>
          <Button size="sm" variant="secondary" disabled={session.busy} onClick={session.signIn}>
            {session.busy ? "Check your wallet…" : "Sign in"}
          </Button>
        </div>
        {session.error && (
          <p role="alert" className="mt-2 text-small text-danger">
            {session.error}
          </p>
        )}
      </Card>
    );

  if (memberships.length === 0)
    return idWhenEmpty ? (
      <Card title="Get added to a team">
        <SaveEzIdCard uid={account.me?.profile.uid} wallet={account.address} database />
      </Card>
    ) : null;

  return (
    <Card title={pending.length ? `Invitations from businesses (${pending.length})` : "Your teams"}>
      <InvitationList memberships={[...pending, ...memberships.filter((m) => m.status !== "invited")]} />
    </Card>
  );
}
