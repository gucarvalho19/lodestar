import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { IconComponent } from '@/components/icons';

/** One entry of the command palette (Ctrl+K). */
export interface Command {
  id: string;
  label: string;
  /** Extra words cmdk matches on (ids, English names). */
  keywords?: string[];
  icon?: IconComponent;
  shortcut?: string;
  run(): void;
}

interface Registry {
  groups: Map<string, { heading: string; items: Command[] }>;
  register(group: string, heading: string, items: Command[]): () => void;
  open: boolean;
  setOpen(open: boolean): void;
}

const CommandContext = createContext<Registry | null>(null);

export function CommandProvider({ children }: { children: ReactNode }) {
  const [groups, setGroups] = useState(() => new Map<string, { heading: string; items: Command[] }>());
  const [open, setOpen] = useState(false);
  // Stable on purpose: features call it from effects, and a new identity per change would loop.
  const register = useCallback((group: string, heading: string, items: Command[]) => {
    setGroups((prev) => new Map(prev).set(group, { heading, items }));
    return () =>
      setGroups((prev) => {
        const next = new Map(prev);
        next.delete(group);
        return next;
      });
  }, []);
  const value = useMemo<Registry>(() => ({ groups, open, setOpen, register }), [groups, open, register]);
  return <CommandContext value={value}>{children}</CommandContext>;
}

export function useCommands(): Registry {
  const ctx = use(CommandContext);
  if (!ctx) throw new Error('useCommands outside CommandProvider');
  return ctx;
}

/**
 * Adds a group of commands to the palette while the calling component is mounted. Each feature registers its own
 * group id (e.g. 'lab.experiments'), so no feature edits the palette itself.
 * `items` must be memoized (useMemo) with stable inputs: a new array every render re-registers in a loop.
 */
export function useRegisterCommands(group: string, heading: string, items: Command[]) {
  const { register } = useCommands();
  useEffect(() => register(group, heading, items), [register, group, heading, items]);
}
