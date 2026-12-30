import { DeleteDustbin01Icon } from "@pikaicons/core-free";
import { PikaIcon } from "@pikaicons/react";
import { type FormEvent, useRef, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Field } from "./ui/field";
import { ErrorNote } from "./ui/page";

export function DeleteAccountDialog({
  email,
  refreshToken,
  onDeleted,
}: {
  email: string;
  refreshToken: string;
  onDeleted: () => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState("");
  const confirmInput = useRef<HTMLInputElement>(null);
  const matches = confirm.trim().toLowerCase() === email.toLowerCase();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest<{ deleted: true }>(refreshToken, "/api/account", {
        method: "DELETE",
        body: JSON.stringify({ confirm: confirm.trim() }),
      });
      setDeleted(true);
      await onDeleted();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not delete your account.",
      );
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) {
          setConfirm("");
          setError("");
        }
      }}
    >
      <Dialog.Trigger render={<Button variant="danger" />}>
        <PikaIcon icon={DeleteDustbin01Icon} size={14} />
        Delete account…
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup initialFocus={confirmInput}>
          {deleted ? (
            <div className="p-5" role="status">
              <Dialog.Title>Your account has been deleted.</Dialog.Title>
              <Dialog.Description className="mt-2">
                Signing you out…
              </Dialog.Description>
            </div>
          ) : (
            <form onSubmit={submit}>
              <div className="p-5">
                <Dialog.Title>Delete your account?</Dialog.Title>
                <Dialog.Description className="mt-2 leading-6">
                  This permanently deletes your private database and everything
                  in it: your schema, records, and saved views. Your API keys
                  and connected apps stop working, and you will be signed out.
                  This cannot be undone.
                </Dialog.Description>
                <Field.Root className="mt-5">
                  <Field.Label>
                    Type <span className="font-mono">{email}</span> to confirm
                  </Field.Label>
                  <Field.Control
                    ref={confirmInput}
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    placeholder={email}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={busy}
                  />
                </Field.Root>
                {error && <ErrorNote className="mt-4">{error}</ErrorNote>}
              </div>
              <Dialog.Actions>
                <Dialog.Close
                  render={
                    <Button type="button" variant="quiet" disabled={busy} />
                  }
                >
                  Cancel
                </Dialog.Close>
                <Button
                  type="submit"
                  variant="danger"
                  disabled={!matches || busy}
                >
                  {busy ? "Deleting…" : "Delete account"}
                </Button>
              </Dialog.Actions>
            </form>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
