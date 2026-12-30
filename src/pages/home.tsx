import { useEffect } from "react";
import { useNavigate } from "react-router";
import { ButtonLink } from "@/components/ui/button";
import { Spinner } from "@/components/ui/status";
import { useWorkspace } from "@/components/workspace-provider";

/** The workspace root has no UI of its own; it opens the first entity. */
export default function HomeRoute() {
  const { schema } = useWorkspace();
  const navigate = useNavigate();
  const first = schema.entities[0]?.name;

  useEffect(() => {
    if (first)
      navigate(`/entities/${encodeURIComponent(first)}`, { replace: true });
  }, [first, navigate]);

  if (!first) {
    return (
      <div className="grid min-h-full place-items-center p-6 text-center">
        <div className="max-w-md">
          <h1 className="text-sm font-medium">Your schema is empty</h1>
          <p className="mt-1 text-sm text-grayscale-10">
            Add your first entity to start storing records.
          </p>
          <ButtonLink className="mt-4" href="/schema">
            Open the schema builder
          </ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-full place-items-center">
      <Spinner className="size-5" />
    </div>
  );
}
