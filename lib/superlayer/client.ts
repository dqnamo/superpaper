"use client";

import { init } from "@superlayer/react";
import schema from "@/superlayer.schema";

export const superlayer = init({
  appId:
    process.env.NEXT_PUBLIC_SUPERLAYER_APP_ID ??
    "00000000-0000-0000-0000-000000000000",
  schema,
});
