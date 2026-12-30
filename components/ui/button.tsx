import { Button as BaseButton, type ButtonProps } from "@base-ui/react/button";
import type { AnchorHTMLAttributes } from "react";
import { Link } from "react-router";
import { cn } from "@/helpers/classname-helper";
import { pill } from "./pill";

type Variant = "light" | "quiet" | "danger";

const size = "h-8 gap-1.5 px-3.5";

export function Button({
  className,
  variant = "light",
  ...props
}: ButtonProps & { variant?: Variant }) {
  return (
    <BaseButton className={cn(pill[variant], size, className)} {...props} />
  );
}

/** A round button with only an icon; name it with `aria-label`. */
export function IconButton({
  className,
  ...props
}: ButtonProps & { "aria-label": string }) {
  return (
    <BaseButton
      className={cn(pill.quiet, "size-7 shrink-0", className)}
      {...props}
    />
  );
}

export function ButtonLink({
  className,
  variant = "light",
  href,
  ...props
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  variant?: Variant;
}) {
  return (
    <Link className={cn(pill[variant], size, className)} to={href} {...props} />
  );
}
