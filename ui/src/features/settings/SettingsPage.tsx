import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  BlocksIcon,
  BrainCircuitIcon,
  DatabaseIcon,
  DownloadIcon,
  type IconComponent,
  PaletteIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from '@/components/icons';
import type { Status } from '@ipc/copilot';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState, Page } from '@/components/page';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useI18n, type T } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { KnowledgeBlock } from './KnowledgeBlock';
import { isFirstRun, normalize, SECTIONS, UPDATE_KEY, useSettingsStatus, type SectionId } from './lib';
import { InterfaceBlock, JevBlock, VersionBlock } from './OtherBlocks';
import { PobBlock } from './PobBlock';
import { ProviderBlock } from './ProviderBlock';
import { ForumBlock, Poe2dbBlock, RepoeBlock, WikiBlock } from './SourcesBlocks';

const SECTION_ICON: Record<SectionId, IconComponent> = {
  copilot: SparklesIcon,
  pob: BlocksIcon,
  sources: DatabaseIcon,
  jev: BrainCircuitIcon,
  interface: PaletteIcon,
  version: DownloadIcon,
};

interface BlockDef {
  id: string;
  section: SectionId;
  /** Dictionary keys whose text the search matches (what the block shows), plus words in both languages. */
  keys: string[];
  words: string;
  render(status: Status): ReactNode;
}

const BLOCKS: BlockDef[] = [
  {
    id: 'provider',
    section: 'copilot',
    keys: ['settings.provider.title', 'settings.provider.desc', 'settings.provider.claude-code', 'settings.provider.anthropic', 'settings.provider.openai-compatible', 'settings.provider.model', 'settings.provider.key', 'settings.provider.url', 'settings.provider.enable', 'settings.provider.answerLang'],
    words: 'agente agent ia ai claude anthropic openai api chave key modelo model provedor provider',
    render: (s) => <ProviderBlock status={s} />,
  },
  {
    id: 'pob',
    section: 'pob',
    keys: ['settings.pob.title', 'settings.pob.desc', 'settings.pob.folder', 'settings.pob.origin', 'settings.pob.origin.managed', 'settings.pob.m.auto'],
    words: 'pob pob2 path of building pasta folder versao version motor engine baixar download atualizar update gerenciado managed',
    render: (s) => <PobBlock status={s} />,
  },
  {
    id: 'knowledge',
    section: 'sources',
    keys: ['settings.kb.title', 'settings.kb.desc', 'settings.kb.check', 'settings.kb.keep', 'settings.kb.src.game', 'settings.kb.src.pob', 'settings.kb.src.repoe'],
    words: 'base conhecimento knowledge patch patches notas notes atualizada atualizar update versao version frescor freshness steam',
    render: (s) => <KnowledgeBlock status={s} />,
  },
  { id: 'wiki', section: 'sources', keys: ['cp.wiki', 'cp.wikiHint'], words: 'wiki poe2wiki fonte source', render: (s) => <WikiBlock status={s} /> },
  { id: 'repoe', section: 'sources', keys: ['cp.repoe', 'cp.repoeHint'], words: 'repoe mods runas runes catalogo catalog fonte source', render: (s) => <RepoeBlock status={s} /> },
  {
    id: 'poe2db',
    section: 'sources',
    keys: ['cp.fc.title', 'cp.fc.intro', 'cp.fc.key', 'cp.fc.keyTest'],
    words: 'poe2db firecrawl creditos credits chave key fonte source',
    render: (s) => <Poe2dbBlock status={s} />,
  },
  {
    id: 'forum',
    section: 'sources',
    keys: ['settings.forum.title', 'settings.forum.intro', 'settings.forum.switch', 'settings.forum.terms'],
    words: 'forum forum oficial official ggg grinding gear notas notes patch hotfix firecrawl creditos credits fonte source',
    render: (s) => <ForumBlock status={s} />,
  },
  {
    id: 'jev',
    section: 'jev',
    keys: ['lab.jev.title', 'lab.jev.intro', 'lab.jev.key', 'lab.jev.route', 'lab.jev.switch'],
    words: 'jev typesafe vercel gateway experimento experiment chave key',
    render: (s) => <JevBlock status={s} />,
  },
  {
    id: 'interface',
    section: 'interface',
    keys: ['settings.interface.title', 'settings.interface.lang', 'settings.interface.theme', 'ui.theme.light', 'ui.theme.dark'],
    words: 'idioma language tema theme claro escuro light dark portugues english',
    render: () => <InterfaceBlock />,
  },
  {
    id: 'version',
    section: 'version',
    keys: ['settings.version.title', 'set.upd.auto', 'update.checkNow'],
    words: 'versao version atualizacao update github',
    render: () => <VersionBlock />,
  },
];

const haystack = (t: T, b: BlockDef) => normalize([...b.keys.map((k) => t(k)), b.words, t(`settings.nav.${b.section}`)].join(' '));

/** `?s=` (and the old `?focus=provider|pob`) to a section id. */
function sectionFrom(params: URLSearchParams): SectionId {
  const focus = params.get('focus');
  if (focus === 'pob') return 'pob';
  if (focus === 'provider') return 'copilot';
  const s = params.get('s');
  return (SECTIONS as readonly string[]).includes(s ?? '') ? (s as SectionId) : 'copilot';
}

/** #/configuracoes. Sections the main process opens (`?s=copilot`), a search over every block, and first-use steps. */
export function SettingsPage() {
  const { t } = useI18n();
  const status = useSettingsStatus();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const current = sectionFrom(params);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const needle = normalize(query);
  const hits = useMemo(() => {
    const words = needle.split(' ').filter(Boolean);
    return words.length ? BLOCKS.filter((b) => words.every((w) => haystack(t, b).includes(w))) : [];
  }, [t, needle]);
  const searching = needle.length > 0;

  // Ctrl+F searches the settings (as in the old screen).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commands = useMemo<Command[]>(
    () => [
      ...(['copilot', 'pob', 'sources', 'jev', 'interface'] as const).map((id) => ({
        id: `settings.go.${id}`,
        label: t(`settings.cmd.${id === 'copilot' ? 'provider' : id}`),
        keywords: [id, 'settings', 'configuracoes'],
        icon: SECTION_ICON[id],
        run: () => navigate(`/configuracoes?s=${id}`),
      })),
      {
        id: 'settings.update',
        label: t('settings.cmd.update'),
        keywords: ['update', 'atualizar', 'version'],
        icon: DownloadIcon,
        run: () => {
          navigate('/configuracoes?s=version');
          void bridge.update.check().then((s) => qc.setQueryData(UPDATE_KEY, s));
        },
      },
      {
        id: 'settings.search',
        label: t('settings.cmd.search'),
        keywords: ['search', 'pesquisar', 'buscar'],
        icon: SearchIcon,
        shortcut: 'Ctrl F',
        run: () => setTimeout(() => searchRef.current?.focus(), 60),
      },
    ],
    [t, navigate, qc],
  );
  useRegisterCommands('settings.sections', t('settings.cmd.group'), commands);

  const go = (id: SectionId) => {
    setQuery('');
    setParams({ s: id });
  };

  const s = status.data;

  const search = (
    <InputGroup className="h-8 w-64">
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        ref={searchRef}
        type="search"
        aria-label={t('settings.search.label')}
        placeholder={t('set.search.ph')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery('');
        }}
      />
      <InputGroupAddon align="inline-end">
        {query ? (
          <InputGroupButton size="icon-xs" aria-label={t('settings.search.clear')} onClick={() => setQuery('')}>
            <XIcon />
          </InputGroupButton>
        ) : (
          <Kbd>Ctrl F</Kbd>
        )}
      </InputGroupAddon>
    </InputGroup>
  );

  return (
    <Page title={t('nav.settings')} sub={t('ui.settings.sub')} actions={s ? search : undefined}>
      {status.isPending ? (
        <div className="grid max-w-5xl grid-cols-[180px_1fr] gap-8">
          <div className="flex flex-col gap-1.5">
            {SECTIONS.map((id) => (
              <Skeleton key={id} className="h-7" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} className="max-w-3xl" />
      ) : s ? (
        <div className="grid max-w-5xl grid-cols-[180px_minmax(0,1fr)] gap-8">
          <nav aria-label={t('nav.settings')} className="sticky top-0 flex flex-col gap-0.5 self-start">
            {SECTIONS.map((id) => {
              const Icon = SECTION_ICON[id];
              const count = searching ? hits.filter((b) => b.section === id).length : null;
              const active = !searching && current === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => go(id)}
                  className={cn(
                    'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                    active && 'bg-accent font-medium text-foreground',
                    count === 0 && 'opacity-45',
                  )}
                >
                  <Icon className={cn('size-3.5 shrink-0', active && 'text-primary')} />
                  <span className="flex-1 truncate">{t(`settings.nav.${id}`)}</span>
                  {count ? <span className="text-[0.6875rem] text-primary tabular-nums">{count}</span> : null}
                </button>
              );
            })}
          </nav>

          <div className="flex min-w-0 flex-col gap-6">
            {/* Nothing set up yet: the guide (features/onboarding) is the short way; these forms stay for the rest. */}
            {isFirstRun(s) && (
              <p className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-[0.8125rem] text-muted-foreground">
                <span className="min-w-0 flex-1">{t('onboarding.settings.hint')}</span>
                <Button asChild size="xs">
                  <Link to="/primeiros-passos">{t('onboarding.help.open')}</Link>
                </Button>
              </p>
            )}
            {s.mock && <p className="rounded-md border border-dashed border-warn/40 bg-warn-soft px-3 py-2 text-xs text-warn">{t('settings.mock')}</p>}
            {s.error && <p className="rounded-md border border-loss/30 bg-loss-soft px-3 py-2 text-xs">{t('settings.engineError', { error: s.error })}</p>}
            {searching ? (
              <>
                <output className="block text-xs text-muted-foreground">
                  {hits.length ? (hits.length === 1 ? t('settings.search.count.one') : t('settings.search.count', { n: hits.length })) : t('set.search.none')}
                </output>
                {SECTIONS.filter((id) => hits.some((b) => b.section === id)).map((id) => (
                  <div key={id} className="flex flex-col gap-3">
                    <h2 className="text-[0.8125rem] font-medium text-muted-foreground">{t(`settings.nav.${id}`)}</h2>
                    {hits
                      .filter((b) => b.section === id)
                      .map((b) => (
                        <div key={b.id}>{b.render(s)}</div>
                      ))}
                  </div>
                ))}
              </>
            ) : (
              <>
                <h2 className="sr-only">{t(`settings.nav.${current}`)}</h2>
                {BLOCKS.filter((b) => b.section === current).map((b) => (
                  <div key={b.id}>{b.render(s)}</div>
                ))}
              </>
            )}
          </div>
        </div>
      ) : null}
    </Page>
  );
}
