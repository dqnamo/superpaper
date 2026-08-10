import "server-only";
import { PlatformApi } from "@instantdb/platform";
import { getServerEnv } from "./env";

export function platformApi() {
  return new PlatformApi({
    auth: { token: getServerEnv().INSTANT_PLATFORM_TOKEN },
  });
}
