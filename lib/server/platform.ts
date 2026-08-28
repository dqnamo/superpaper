import "server-only";
import { PlatformApi } from "@instantdb/platform";
import { getServerEnv } from "./env";

export function platformApi() {
  const env = getServerEnv();
  return new PlatformApi({
    apiURI: env.INSTANT_API_URI,
    auth: { token: env.INSTANT_PLATFORM_TOKEN },
  });
}
