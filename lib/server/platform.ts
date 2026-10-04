import "server-only";
import { PlatformApi } from "@superlayer/platform";
import { getServerEnv } from "./env";

export function platformApi() {
  return new PlatformApi({
    auth: { token: getServerEnv().SUPERLAYER_PLATFORM_TOKEN },
  });
}
