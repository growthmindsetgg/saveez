"use client";

import { ErrorView } from "@/components/error-view";

/**
 * Any app page that throws while rendering (for example the old "-5" crash on Themes, red audit I-01)
 * shows this inside the app shell, so the navigation, Sell and the notices stay usable.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} compact />;
}
