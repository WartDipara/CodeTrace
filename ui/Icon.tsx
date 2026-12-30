import { createElement } from 'react';
import {
  createElement as makeIcon,
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Boxes,
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsRight,
  CircleHelp,
  Clapperboard,
  Code,
  CodeXml,
  Component,
  CornerDownRight,
  CornerLeftUp,
  File,
  FileCode,
  FileJson,
  Focus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitFork,
  Group,
  House,
  ListCollapse,
  ListOrdered,
  ListPlus,
  Minus,
  MousePointer2,
  Network,
  Palette,
  PanelLeft,
  PanelRight,
  PanelsTopLeft,
  Plus,
  Radio,
  RefreshCw,
  Repeat2,
  Save,
  Scan,
  Search,
  Shapes,
  SquareDashed,
  SquareFunction,
  Variable,
  Workflow,
  WrapText,
  X,
} from 'lucide';

const icons = {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Boxes,
  Braces,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsRight,
  CircleHelp,
  Clapperboard,
  Code,
  CodeXml,
  Component,
  CornerDownRight,
  CornerLeftUp,
  File,
  FileCode,
  FileJson,
  Focus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitFork,
  Group,
  House,
  ListCollapse,
  ListOrdered,
  ListPlus,
  Minus,
  MousePointer2,
  Network,
  Palette,
  PanelLeft,
  PanelRight,
  PanelsTopLeft,
  Plus,
  Radio,
  RefreshCw,
  Repeat2,
  Save,
  Scan,
  Search,
  Shapes,
  SquareDashed,
  SquareFunction,
  Variable,
  Workflow,
  WrapText,
  X,
};

function shape(name: string) {
  const key = name.replace(/(?:^|-)([a-z0-9])/g, (_, letter) => letter.toUpperCase()) as keyof typeof icons;
  return icons[key] ?? icons.Box;
}
export function icon(name: string) {
  return makeIcon(shape(name));
}
export function Icon({ name, color }: { name: string; color?: string }) {
  const [, , children] = shape(name);
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      stroke={color || 'currentColor'}
      fill="none"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children?.map(([tag, attrs], i) => createElement(tag, { ...attrs, key: i }))}
    </svg>
  );
}
