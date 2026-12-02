import { handleLogin } from "@/lib/server/analytics/login";

/** POST /api/admin/login: the admin password form (lib/server/analytics/login.ts, docs/ADMIN.md). */
export async function POST(request: Request) {
  return handleLogin(request);
}
