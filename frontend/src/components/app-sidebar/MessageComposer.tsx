import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';

type Props = Omit<ComponentProps<'textarea'>, 'children'> & {
  suggestions?: ReactNode;
  children: ReactNode;
  action: ComponentProps<typeof Button>;
};

export function MessageComposer({ suggestions, children, action, ...input }: Props) {
  return (
    <div className="bg-background relative m-2 rounded-xl p-2 shadow-sm">
      {suggestions}
      <textarea {...input} rows={3}
        className="block w-full resize-none border-0 bg-transparent p-1 text-sm focus:outline-none! focus:ring-0!" />
      <div className="flex items-center justify-between gap-2">
        {children}
        <Button {...action} size="icon" className="size-7 rounded-full" />
      </div>
    </div>
  );
}
