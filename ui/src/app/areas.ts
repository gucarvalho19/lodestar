import {
  BlocksIcon,
  ChartCandlestickIcon,
  CircleHelpIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  LayoutGridIcon,
  RouteIcon,
  type IconComponent,
  NotebookPenIcon,
  ScanSearchIcon,
  Settings2Icon,
  TrendingUpIcon,
} from '@/components/icons';

/**
 * Every destination of the app. The hashes are the ones the main process opens (#/copilot,
 * #/configuracoes?s=copilot, #/ajuda): keep them. `owner` is the folder that builds the screen.
 */
export interface Area {
  id: string;
  path: string;
  label: string;
  /** One short word for the rail. */
  short: string;
  sub: string;
  icon: IconComponent;
  owner: string;
  calls: string[];
  /** The area shows a build: with none in the list it only asks for one, so the rail dims it. */
  needsBuild?: boolean;
}

export const LAB_AREAS: Area[] = [
  { id: 'overview', short: 'ui.rail.overview', path: '/copilot', label: 'ui.overview', sub: 'ui.overview.sub', icon: LayoutGridIcon, owner: 'features/build', calls: ['list_builds', 'get_build_summary', 'calc_stats', 'load_build'] },
  { id: 'build', short: 'ui.rail.build', path: '/copilot/build', label: 'cp.build', sub: 'ui.area.build.sub', icon: BlocksIcon, owner: 'features/build', calls: ['get_build_summary', 'calc_stats', 'get_defenses', 'import_build', 'export_build'], needsBuild: true },
  { id: 'lab', short: 'ui.rail.lab', path: '/copilot/lab', label: 'cp.lab', sub: 'ui.area.lab.sub', icon: FlaskConicalIcon, owner: 'features/lab', calls: ['run_experiment', 'get_experiment', 'cancel_experiment', 'diff_build_revisions', 'promote_experiment_candidate'], needsBuild: true },
  { id: 'item', short: 'ui.rail.item', path: '/copilot/item', label: 'cp.item', sub: 'ui.area.item.sub', icon: ScanSearchIcon, owner: 'features/build', calls: ['simulate_item'], needsBuild: true },
  { id: 'revisions', short: 'ui.rail.revisions', path: '/copilot/revisions', label: 'cp.revisions', sub: 'ui.area.revisions.sub', icon: GitBranchIcon, owner: 'features/lab', calls: ['list_revisions', 'diff_build_revisions', 'merge_build_branch', 'restore_revision'], needsBuild: true },
  { id: 'plan', short: 'ui.rail.plan', path: '/copilot/progression', label: 'cp.plan', sub: 'ui.area.plan.sub', icon: TrendingUpIcon, owner: 'features/build', calls: ['create_progression_plan'], needsBuild: true },
  { id: 'market', short: 'ui.rail.market', path: '/copilot/market', label: 'cp.market', sub: 'ui.area.market.sub', icon: ChartCandlestickIcon, owner: 'features/build', calls: ['get_market_prices'], needsBuild: true },
  { id: 'notes', short: 'ui.rail.notes', path: '/copilot/notes', label: 'cp.notes', sub: 'ui.area.notes.sub', icon: NotebookPenIcon, owner: 'features/settings', calls: ['copilot.notes.*'] },
];

export const APP_AREAS: Area[] = [
  { id: 'campaign', short: 'campaign.rail', path: '/campanha', label: 'campaign.title', sub: 'campaign.sub', icon: RouteIcon, owner: 'features/campaign', calls: ['campaign.*'] },
  { id: 'settings', short: 'ui.rail.settings', path: '/configuracoes', label: 'nav.settings', sub: 'ui.settings.sub', icon: Settings2Icon, owner: 'features/settings', calls: ['copilot.status', 'copilot.save', 'pob.validate', 'config.set'] },
  { id: 'help', short: 'ui.rail.help', path: '/ajuda', label: 'nav.about', sub: 'about.purpose', icon: CircleHelpIcon, owner: 'features/settings', calls: ['update.get'] },
];

export const ALL_AREAS = [...LAB_AREAS, ...APP_AREAS];

/**
 * How the rail groups the destinations (D40), top to bottom, a thin line between groups: the build and its history;
 * testing a change; planning what comes next; the player's notes. Settings and help stay at the foot. No destination
 * was taken out and no path changed.
 */
export const RAIL_GROUPS: { id: string; label: string; areas: string[] }[] = [
  { id: 'build', label: 'ui.rail.group.build', areas: ['overview', 'build', 'revisions'] },
  { id: 'test', label: 'ui.rail.group.test', areas: ['lab', 'item'] },
  { id: 'plan', label: 'ui.rail.group.plan', areas: ['plan', 'market', 'campaign'] },
  { id: 'notes', label: 'ui.rail.group.notes', areas: ['notes'] },
];
export const RAIL_FOOT = ['settings', 'help'];
export const areaById = (id: string) => ALL_AREAS.find((a) => a.id === id)!;
