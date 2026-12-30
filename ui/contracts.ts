export const languages: Record<string, string> = {
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  lua: 'Lua',
  go: 'Go',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  java: 'Java',
  python: 'Python',
};
export interface Project {
  id: string;
  title: string;
  path: string;
  kind: 'creator' | 'go' | 'folder';
  languages: Record<string, number>;
}
export interface Preview {
  roots: Array<Project & { entries: Array<{ path: string; dir: boolean; skip: boolean }> }>;
}
export interface Diagnostic {
  file: string;
  line: number;
  message: string;
  level: string;
}
export interface Snapshot {
  revision: number;
  root: string;
  rootId: string;
  hash: string;
  roots: Project[];
  recents: string[];
  stats: {
    languages: Record<string, number>;
    scene: number;
    prefab: number;
    script: number;
    node: number;
    component: number;
    go: number;
    folder: number;
    unresolved: number;
  };
  nodes: Array<{ id: string; kind: string; name: string; file?: string; scope?: string; owner?: string }>;
  edges: Array<{ a: string; b: string; k: string; possible?: boolean }>;
  refs: unknown[];
  issues: Diagnostic[];
  reportPath?: string;
  reportError?: string;
  reportSummary?: { directedFilePairs: number; candidateEdges: number };
  hasReport: boolean;
}
export type HostEvents = {
  preview: Preview;
  ready: Snapshot;
  failed: { message: string; folder: string; preview: boolean };
  progress: string;
  notice: string;
  cancelled: undefined;
  recents: string[];
};
export type EventArgs = { [K in keyof HostEvents]: [K, HostEvents[K]] }[keyof HostEvents];
export type Listener = (...event: EventArgs) => void;
export type PathCommand = 'loadWorkspace' | 'saveWorkspace' | 'exportReport' | 'pick';
export type Command =
  | PathCommand
  | 'init'
  | 'version'
  | 'rescan'
  | 'scan'
  | 'cancel'
  | 'discard'
  | 'preview'
  | 'remove'
  | 'recent'
  | 'showReport'
  | 'source';
export type CommandArg = number | { revision: number; file: string };
export type Run = (command: Command, arg?: CommandArg) => Promise<unknown>;
export interface Studio {
  run: Run;
  listen: (listener: Listener) => () => void;
  platform: string;
}
export interface Listing {
  folder: string;
  parent: string;
  directories: string[];
  files: string[];
  separator: string;
}
export interface Picker {
  kind: PathCommand;
  revision?: number;
}
declare global {
  interface Window {
    studio?: Studio;
  }
}
