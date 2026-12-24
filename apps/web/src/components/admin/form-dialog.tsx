'use client';

import { Info, PencilLine, TriangleAlert } from 'lucide-react';
import { useActionState, useState, type ReactNode } from 'react';
import type { ActionState } from '@/lib/action-state';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { InlineAlert } from '@/components/ui/inline-alert';
import { cn } from '@/lib/utils';
import { TemporaryPasswordNotice } from './temporary-password-notice';

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export interface FormDialogProps {
  trigger: string;
  title: string;
  description?: string;
  submitLabel: string;
  /** Required unless `readOnly`. */
  action?: Action;
  /** Form fields (hidden ids included). Absent for plain confirmations. */
  children?: ReactNode;
  destructive?: boolean;
  /** Informational dialog: no submit button, the cancel button reads "Cerrar". */
  readOnly?: boolean;
  triggerVariant?: 'default' | 'outline' | 'ghost';
}

/**
 * Button + dialog + Server Action form. The form state lives inside the dialog content, so closing the
 * dialog unmounts it and discards any temporary password that was shown. The layout is mc2ui's
 * "Guarded Action Dialog" on Radix, which already owns the focus trap and the scroll lock.
 */
export function FormDialog({ trigger, triggerVariant = 'outline', destructive, ...rest }: FormDialogProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant={destructive ? 'destructive' : triggerVariant}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <FormDialogBody {...rest} destructive={destructive} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function FormDialogBody({ title, description, submitLabel, action, children, destructive, readOnly, close }: Omit<FormDialogProps, 'trigger' | 'triggerVariant'> & { close: () => void }) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const next = action ? await action(prev, formData) : { done: true };
    if (next.done && !next.temporaryPassword) close();
    return next;
  }, {});

  const Icon = destructive ? TriangleAlert : readOnly ? Info : PencilLine;
  return (
    <>
      <div className="flex items-start gap-4 pr-6">
        <span aria-hidden className={cn('flex size-11 shrink-0 items-center justify-center rounded-2xl border', destructive ? 'border-destructive/25 bg-destructive/10 text-destructive' : 'bg-muted')}>
          <Icon className="size-5" />
        </span>
        <DialogHeader className="min-h-11 flex-1 justify-center gap-1 text-left">
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
      </div>
      {state.temporaryPassword ? (
        <>
          <TemporaryPasswordNotice email={state.temporaryPassword.email} password={state.temporaryPassword.value} expiresAt={state.temporaryPassword.expiresAt} />
          <DialogFooter className="-mx-6 -mb-6 border-t bg-muted/40 px-6 py-4">
            <Button type="button" onClick={close}>
              Cerrar
            </Button>
          </DialogFooter>
        </>
      ) : (
        <form action={formAction} className="space-y-4">
          {children}
          {state.error ? (
            <InlineAlert variant="error">
              {state.error}
            </InlineAlert>
          ) : null}
          <DialogFooter className="-mx-6 -mb-6 border-t bg-muted/40 px-6 py-4">
            <Button type="button" variant="outline" onClick={close}>
              {readOnly ? 'Cerrar' : 'Cancelar'}
            </Button>
            {readOnly ? null : (
              <Button type="submit" disabled={pending} variant={destructive ? 'destructive' : 'default'}>
                {pending ? 'Procesando…' : submitLabel}
              </Button>
            )}
          </DialogFooter>
        </form>
      )}
    </>
  );
}
