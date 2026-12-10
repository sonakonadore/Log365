import { getChatGPTUser } from "../../chatgpt-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getChatGPTUser();
  return Response.json(user ? { email: user.email } : { email: null }, {
    status: user ? 200 : 401,
    headers: { "Cache-Control": "private, no-store" },
  });
}
