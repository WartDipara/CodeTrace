import type { Diagnostic, Run, Snapshot } from './contracts';
import type { NodeTab, Outline } from './view';

// Typed boundary around the imperative graph viewport and source renderer.
export function mountEditor(options: {
  run: Run;
  onOutline: (outline: Outline) => void;
  onTabs: (tabs: NodeTab[]) => void;
}): {
  init: (data: Snapshot) => void;
  dock: (name: 'issueDock' | 'reportDock' | 'codeDock') => void;
  jumpIssue: (d: Diagnostic) => void;
  dialog: (title: string, message: string) => void;
  help: () => Promise<void>;
  dispose: () => void;
};
