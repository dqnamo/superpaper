import type { ReactNode } from "react";
import { cn } from "@/helpers/classname-helper";

/** A page of text and settings in the workspace, titled like the homepage. */
export function Page({
  title,
  intro,
  actions,
  children,
}: {
  title: string;
  intro: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="max-w-5xl px-5 py-8 md:px-10 md:py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-md">
          <h1 className="text-xl font-medium leading-snug tracking-[-0.01em]">
            {title}
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-grayscale-11 text-pretty">
            {intro}
          </p>
        </div>
        {actions && <div className="flex gap-1">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/** Something went wrong, in words. */
export function ErrorNote({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      role="alert"
      className={cn(
        "rounded-xl bg-red-2 px-3.5 py-2.5 text-sm text-red-11",
        className,
      )}
    >
      {children}
    </p>
  );
}
