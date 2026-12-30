import { cn } from "@/helpers/classname-helper";

/**
 * A grid of records with a line around every cell. The lines are the cells'
 * own, as collapsed borders don't stay with a sticky header.
 */
const Root = ({ className, ...props }: React.ComponentProps<"table">) => (
  <table
    className={cn(
      "w-full border-separate border-spacing-0 text-left text-sm",
      className,
    )}
    {...props}
  />
);
const Header = ({ className, ...props }: React.ComponentProps<"thead">) => (
  <thead className={cn("sticky top-0 z-10 bg-white", className)} {...props} />
);
const Body = (props: React.ComponentProps<"tbody">) => <tbody {...props} />;
const Row = (props: React.ComponentProps<"tr">) => <tr {...props} />;
const Head = ({ className, ...props }: React.ComponentProps<"th">) => (
  <th
    scope="col"
    className={cn(
      "h-9 whitespace-nowrap border-r border-b px-3 font-mono text-[11px] font-normal text-grayscale-9 first:pl-5 last:border-r-0 md:first:pl-6",
      className,
    )}
    {...props}
  />
);
const Cell = ({ className, ...props }: React.ComponentProps<"td">) => (
  <td
    className={cn(
      "h-9 max-w-72 truncate border-r border-b px-3 py-0 text-grayscale-10 first:pl-5 last:border-r-0 md:first:pl-6",
      className,
    )}
    {...props}
  />
);

export const Table = { Root, Header, Body, Row, Head, Cell };
