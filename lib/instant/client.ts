"use client";

import { init } from "@instantdb/react";
import schema from "@/instant.schema";
import { browserInstantConfig } from "./config";

export const instant = init({
  appId:
    process.env.NEXT_PUBLIC_INSTANT_APP_ID ??
    "00000000-0000-0000-0000-000000000000",
  schema,
  ...browserInstantConfig(),
});
