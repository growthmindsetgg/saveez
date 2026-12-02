import { handleLogout } from "@/lib/server/analytics/login";

/** POST /api/admin/logout: ends the admin session (lib/server/analytics/login.ts). */
export async function POST(request: Request) {
  return handleLogout(request);
}
