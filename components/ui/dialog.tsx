import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { cn } from "@/helpers/classname-helper";

function Backdrop({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Backdrop>) {
  return (
    <BaseDialog.Backdrop
      className={cn(
        "fixed inset-0 z-50 bg-grayscale-12/20 transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function Popup({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Popup>) {
  return (
    <BaseDialog.Popup
      className={cn(
        "fixed left-1/2 top-1/2 z-50 flex max-h-[min(760px,calc(100vh-32px))] w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 -translate-y-1/2 origin-center flex-col overflow-hidden rounded-2xl border border-grayscale-4 bg-white shadow-xl outline-none transition-[opacity,transform] duration-150 ease-out data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function Title({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Title>) {
  return (
    <BaseDialog.Title
      className={cn("text-base font-medium tracking-[-0.01em]", className)}
      {...props}
    />
  );
}

function Description({
  className,
  ...props
}: React.ComponentProps<typeof BaseDialog.Description>) {
  return (
    <BaseDialog.Description
      className={cn(
        "text-sm leading-6 text-grayscale-11 text-pretty",
        className,
      )}
      {...props}
    />
  );
}

/** The buttons at the bottom of a dialog. */
function Actions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("flex justify-end gap-1 border-t px-5 py-3.5", className)}
      {...props}
    />
  );
}

export const Dialog = {
  Root: BaseDialog.Root,
  Trigger: BaseDialog.Trigger,
  Portal: BaseDialog.Portal,
  Close: BaseDialog.Close,
  Backdrop,
  Popup,
  Title,
  Description,
  Actions,
};

export const AlertDialog = Dialog;
