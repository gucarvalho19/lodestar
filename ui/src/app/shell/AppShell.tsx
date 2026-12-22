import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Toaster } from '@/components/ui/sonner';
import { AgentPanel } from '@/features/agent/AgentPanel';
import { CampaignRuntime } from '@/features/campaign/hooks';
import { useOnboardingCommands } from '@/features/onboarding/hooks';
import { CommandPalette } from './CommandPalette';
import { NavRail } from './NavRail';
import { TopBar } from './TopBar';

const AGENT_KEY = 'lodestar:agent-open';

/** Three zones: rail, canvas, agent (resizable, collapsible with Ctrl+J). */
export function AppShell() {
  const agentRef = useRef<PanelImperativeHandle | null>(null);
  // Read once: after mount the panel is the source of truth and onResize keeps this in step.
  const [agentOpen, setAgentOpen] = useState(() => localStorage.getItem(AGENT_KEY) !== '0');

  // "Open the first steps" in the palette, on every screen (D40).
  useOnboardingCommands();

  const toggleAgent = useCallback(() => {
    const panel = agentRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  }, []);

  useEffect(() => {
    localStorage.setItem(AGENT_KEY, agentOpen ? '1' : '0');
  }, [agentOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleAgent();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleAgent]);

  // A screen that hands a question to the agent ("Explicar", "Perguntar ao agente") must show the answer: open the
  // panel if it is collapsed, otherwise the question goes out and the player sees nothing.
  useEffect(() => {
    const onAsk = () => {
      const panel = agentRef.current;
      if (panel?.isCollapsed()) panel.expand();
    };
    window.addEventListener('lodestar:agent-ask', onAsk);
    return () => window.removeEventListener('lodestar:agent-ask', onAsk);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <TopBar agentOpen={agentOpen} onToggleAgent={toggleAgent} />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <ResizablePanelGroup orientation="horizontal" className="min-w-0 flex-1">
          <ResizablePanel id="canvas" minSize={480} className="min-w-0">
            <main className="h-full min-w-0">
              <Outlet />
            </main>
          </ResizablePanel>
          <ResizableHandle className="transition-colors hover:bg-primary/40 data-[separator=active]:bg-primary" />
          <ResizablePanel
            id="agent"
            panelRef={agentRef}
            defaultSize={agentOpen ? 380 : 0}
            minSize={320}
            maxSize="50"
            collapsible
            collapsedSize={0}
            onResize={(size) => setAgentOpen(size.inPixels > 0)}
          >
            <AgentPanel onClose={toggleAgent} />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      <CommandPalette onToggleAgent={toggleAgent} />
      <CampaignRuntime />
      <Toaster />
    </div>
  );
}
