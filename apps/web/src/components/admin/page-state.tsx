import { InlineAlert } from '@/components/ui/inline-alert';

export function ErrorNotice({ message }: { message: string }) {
  return (
    <InlineAlert variant="error">
      {message}
    </InlineAlert>
  );
}

export function NoAccess() {
  return <ErrorNotice message="No tienes acceso a esta sección." />;
}
