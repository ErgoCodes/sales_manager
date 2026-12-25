'use client';

import { useActionState, useState } from 'react';
import type { Permission } from '@monaco/contracts';
import type { ActionState } from '@/lib/action-state';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { InlineAlert } from '@/components/ui/inline-alert';
import { Label } from '@/components/ui/label';
import { buildAssignments, rowsFromAssignments, type AssignmentRow } from '@/lib/admin/assignments';
import type { components } from '@/lib/api/schema';
import { SELECT_CLASS } from '../../catalogo/form-field';
import { replaceAssignmentsAction } from './actions';

interface RoleOption {
  id: string;
  name: string;
  permissions: readonly Permission[];
}
interface LocationOption {
  id: string;
  name: string;
}

let rowCounter = 0;
const newKey = () => `new-${++rowCounter}`;

/**
 * Edits the whole assignment set of one user (role + scope). Saving replaces it atomically through
 * `PUT /users/:id/assignments`; the API validates ownership, escalation and scope rules again.
 */
export function AssignmentsEditor({ userId, roles, locations, initial }: { userId: string; roles: readonly RoleOption[]; locations: readonly LocationOption[]; initial: readonly components['schemas']['Assignment_Output'][] }) {
  const [rows, setRows] = useState<AssignmentRow[]>(() => rowsFromAssignments(initial));
  const [state, formAction, pending] = useActionState<ActionState, FormData>(replaceAssignmentsAction, {});
  const built = buildAssignments(rows, roles);

  const update = (key: string, patch: Partial<AssignmentRow>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const toggleLocation = (row: AssignmentRow, locationId: string, checked: boolean) =>
    update(row.key, { locationIds: checked ? [...row.locationIds.filter((l) => l !== locationId), locationId] : row.locationIds.filter((l) => l !== locationId) });

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="id" value={userId} />
      <input type="hidden" name="payload" value={JSON.stringify({ assignments: built.ok ? built.assignments : [] })} />
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Este usuario no tiene asignaciones: no podrá hacer nada hasta que le asignes un rol.</p> : null}
      {rows.map((row, index) => (
        <fieldset key={row.key} aria-label={`Asignación ${index + 1}`} className="space-y-3 rounded-2xl border bg-card p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`role-${row.key}`}>Rol</Label>
              <select id={`role-${row.key}`} value={row.roleId} onChange={(event) => update(row.key, { roleId: event.target.value })} className={SELECT_CLASS}>
                <option value="">Elige un rol</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`scope-${row.key}`}>Alcance</Label>
              <select id={`scope-${row.key}`} value={row.scope} onChange={(event) => update(row.key, { scope: event.target.value as AssignmentRow['scope'] })} className={SELECT_CLASS}>
                <option value="tenant">Todo el negocio</option>
                <option value="locations">Puntos de venta específicos</option>
              </select>
            </div>
          </div>
          {row.scope === 'locations' ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">Puntos de venta</p>
              {locations.map((location) => {
                const id = `loc-${row.key}-${location.id}`;
                return (
                  <div key={location.id} className="flex items-center gap-2">
                    <Checkbox id={id} checked={row.locationIds.includes(location.id)} onChange={(event) => toggleLocation(row, location.id, event.target.checked)} />
                    <Label htmlFor={id} className="font-normal">
                      {location.name}
                    </Label>
                  </div>
                );
              })}
            </div>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={() => setRows((cur) => cur.filter((r) => r.key !== row.key))}>
            Quitar
          </Button>
        </fieldset>
      ))}
      {!built.ok && rows.length > 0 ? (
        <InlineAlert variant="error">
          {built.error}
        </InlineAlert>
      ) : null}
      {state.error ? (
        <InlineAlert variant="error">
          {state.error}
        </InlineAlert>
      ) : null}
      {state.done ? <InlineAlert variant="success">Asignaciones guardadas.</InlineAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setRows((cur) => [...cur, { key: newKey(), roleId: '', scope: 'tenant', locationIds: [] }])}>
          Agregar asignación
        </Button>
        <Button type="submit" disabled={pending || !built.ok}>
          {pending ? 'Guardando…' : 'Guardar asignaciones'}
        </Button>
      </div>
    </form>
  );
}
