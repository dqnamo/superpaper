"use client";

import { useParams } from "next/navigation";
import { ViewPage } from "@/components/view-page";

export default function ViewRoute() {
  const params = useParams<{ view: string }>();
  return <ViewPage key={params.view} slug={params.view} />;
}
