"use client";

import { Button as BaseButton, type ButtonProps } from "@base-ui/react/button";
import Link, { type LinkProps } from "next/link";
import type { AnchorHTMLAttributes } from "react";
import { cn } from "@/helpers/classname-helper";

const variants = {
  primary:
    "border-grayscale-12 bg-grayscale-12 text-grayscale-0 hover:bg-grayscale-11 hover:border-grayscale-11 dark:border-grayscale-7 dark:bg-grayscale-7 dark:text-grayscale-12 dark:hover:bg-grayscale-8",
  secondary:
    "border-grayscale-5 bg-grayscale-1 text-grayscale-12 hover:border-grayscale-6 hover:bg-grayscale-3 dark:bg-grayscale-2",
  ghost:
    "border-transparent bg-transparent text-grayscale-11 hover:bg-grayscale-3 hover:text-grayscale-12",
  danger: "border-red-9 bg-red-9 text-white hover:opacity-90",
} as const;

export function Button({
  className,
  variant = "primary",
  ...props
}: ButtonProps & { variant?: keyof typeof variants }) {
  return (
    <BaseButton
      className={cn(
        "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-b-2 px-3 text-sm font-medium outline-none transition-[background-color,border-color,color,transform] duration-150 ease-out enabled:active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

export function ButtonLink({
  className,
  variant = "secondary",
  ...props
}: LinkProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps> & {
    variant?: keyof typeof variants;
  }) {
  return (
    <Link
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-b-2 px-3 text-sm font-medium outline-none transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-accent-8 focus-visible:ring-offset-2 motion-reduce:transform-none",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
