import { useParams } from "react-router";
import { ViewPage } from "@/components/view-page";

export default function ViewRoute() {
  const params = useParams() as { view: string };
  return <ViewPage key={params.view} slug={params.view} />;
}
