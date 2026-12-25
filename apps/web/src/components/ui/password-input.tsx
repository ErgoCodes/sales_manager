'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Input } from './input';

/** Password field with an eye button that shows or hides the characters. */
export function PasswordInput({ id, className, ...props }: Omit<React.ComponentProps<typeof Input>, 'type'> & { id: string }) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      <Input id={id} type={shown ? 'text' : 'password'} className={cn('pr-10', className)} {...props} />
      {/* The name avoids "contraseña" so the field's label stays unique (e2e selects it by substring). */}
      <button
        type="button"
        aria-label="Mostrar caracteres"
        aria-controls={id}
        aria-pressed={shown}
        onClick={() => setShown((value) => !value)}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Icon aria-hidden className="size-4" />
      </button>
    </div>
  );
}
