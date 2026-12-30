import type { Diagnostic, Run, Snapshot } from './contracts';

export interface NodeTab {
  title: string;
  symbol: string;
  label: string;
  active: boolean;
  select: () => void;
  close: () => void;
}
interface OutlineItem {
  id: string;
  name: string;
  title: string;
  details: string;
  symbol: string;
  color: string;
  group: boolean;
  indent: number;
  open: boolean;
  count: number;
  muted: boolean;
  selected: boolean;
  select: (toggle: boolean, another: boolean) => void;
  inspect: () => void;
}
export interface Outline {
  rows: OutlineItem[];
  reveal?: boolean;
  count?: number;
  more?: () => void;
}
export interface WorkspaceProps {
  tabs: NodeTab[];
  outline: Outline;
  data: Snapshot | null;
  failure: string;
  jump: (d: Diagnostic) => void;
  run: Run;
}
