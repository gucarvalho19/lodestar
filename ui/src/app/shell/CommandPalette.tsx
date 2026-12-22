import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { CheckIcon, LanguagesIcon, MessageSquareTextIcon, MoonIcon, PanelRightIcon, SunIcon, UserRoundIcon } from '@/components/icons';
import {
  Command as CommandRoot,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { ALL_AREAS } from '@/app/areas';
import { useCommands, useRegisterCommands, type Command } from '@/app/commands';
import { askAgent } from '@/features/build/agent-ask';
import { useTheme } from '@/app/theme';
import { useI18n } from '@/i18n/i18n';
import { useSelectedBuild } from '@/lib/selection';

/** Ctrl+K: the main way to move around. Features add their own groups with useRegisterCommands. */
export function CommandPalette({ onToggleAgent }: { onToggleAgent(): void }) {
  const { t, lang, setLang } = useI18n();
  const { open, setOpen, groups } = useCommands();
  const { resolved, setChoice } = useTheme();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { id: selected, builds, select } = useSelectedBuild();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  // Any navigation (rail, link, back) closes the palette.
  useEffect(() => setOpen(false), [pathname, setOpen]);
  // A closed palette forgets what was typed (adjusted during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) setQuery('');
  }

  // Whatever was typed can always go to the agent: the palette is also the quickest way to ask for an experiment.
  const question = query.trim();
  const ask = () => {
    setOpen(false);
    if (askAgent(question, selected ? { build: selected } : {})) return;
    void navigator.clipboard?.writeText(question);
    toast(t('ui.command.askCopied'), { description: question });
  };

  const go = useMemo<Command[]>(
    () =>
      ALL_AREAS.map((a) => ({
        id: `go.${a.id}`,
        label: t(a.label),
        keywords: [a.id, a.path],
        icon: a.icon,
        run: () => navigate({ pathname: a.path, search: a.path.startsWith('/copilot') ? search : '' }),
      })),
    [t, navigate, search],
  );
  useRegisterCommands('app.go', t('ui.command.go'), go);

  const buildCommands = useMemo<Command[]>(
    () =>
      builds.map((b) => ({
        id: `build.${b.id}`,
        label: b.name,
        keywords: [b.id, b.class ?? '', b.ascendancy ?? ''],
        icon: b.id === selected ? CheckIcon : UserRoundIcon,
        run: () => select(b.id),
      })),
    [builds, selected, select],
  );
  useRegisterCommands('app.builds', t('ui.command.builds'), buildCommands);

  const prefs = useMemo<Command[]>(
    () => [
      {
        id: 'pref.theme',
        label: t('ui.theme.toggle'),
        icon: resolved === 'dark' ? SunIcon : MoonIcon,
        keywords: ['theme', 'tema', 'dark', 'light'],
        run: () => setChoice(resolved === 'dark' ? 'light' : 'dark'),
      },
      {
        id: 'pref.lang',
        label: t('ui.lang.toggle'),
        icon: LanguagesIcon,
        keywords: ['language', 'idioma'],
        run: () => setLang(lang === 'en' ? 'pt-BR' : 'en'),
      },
      { id: 'pref.agent', label: t('ui.agent.toggle'), icon: PanelRightIcon, shortcut: 'Ctrl J', run: onToggleAgent },
    ],
    [t, resolved, setChoice, lang, setLang, onToggleAgent],
  );
  useRegisterCommands('app.prefs', t('ui.command.prefs'), prefs);

  // Fixed order for the app's own groups, then whatever features registered.
  const order = ['app.builds', 'app.go'];
  const entries = [...groups.entries()].sort(([a], [b]) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title={t('ui.command.trigger')} description={t('ui.command.placeholder')} className="sm:max-w-xl">
      {/* shadcn's CommandDialog no longer includes the cmdk root: it must wrap the input and list. */}
      <CommandRoot>
        <CommandInput placeholder={t('ui.command.placeholder')} value={query} onValueChange={setQuery} />
        <CommandList className="scrollbar-thin">
          {question.length < 3 && <CommandEmpty>{t('ui.command.empty')}</CommandEmpty>}
          {entries.map(([key, group], i) => (
            <div key={key}>
              {i > 0 && <CommandSeparator />}
              <CommandGroup heading={group.heading}>
                {group.items.map((c) => {
                  const Icon = c.icon;
                  return (
                    <CommandItem
                      key={c.id}
                      value={`${c.label} ${(c.keywords ?? []).join(' ')} ${c.id}`}
                      onSelect={() => {
                        setOpen(false);
                        c.run();
                      }}
                    >
                      {Icon && <Icon />}
                      <span>{c.label}</span>
                      {c.shortcut && <CommandShortcut>{c.shortcut}</CommandShortcut>}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </div>
          ))}
          {question.length >= 3 && (
            <>
              <CommandSeparator />
              {/* forceMount on both: cmdk would hide a group whose only item is not scored by its own filter. */}
              <CommandGroup forceMount heading={t('ui.command.agent')}>
                <CommandItem forceMount value={`ask-agent ${question}`} onSelect={ask}>
                  <MessageSquareTextIcon />
                  <span className="min-w-0 truncate">{t('ui.command.ask', { q: question })}</span>
                </CommandItem>
              </CommandGroup>
            </>
          )}
        </CommandList>
      </CommandRoot>
    </CommandDialog>
  );
}
