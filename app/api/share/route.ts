import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { shareRequest } from "../../../lib/share/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return shareRequest(request, env, await getChatGPTUser());
}

export const POST = GET;
