import { env, waitUntil } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { dispatchGroupDiaryPush } from "../../../lib/push-server";
import { shareRequest } from "../../../lib/share/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return shareRequest(request, env, await getChatGPTUser(), undefined, version => {
    waitUntil(dispatchGroupDiaryPush(env.DB!, version).catch(() => console.warn("Group diary push dispatch failed")));
  });
}

export const POST = GET;
