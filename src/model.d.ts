import type { icons } from './icons';

export interface FileInfo {
  key: string;
  label: string;
  title: string;
  color: string;
  count: number;
}

export interface SidebarGroup<File> {
  id: string;
  color: string;
  label: string;
  parent?: string;
  files: File[];
}

interface DisplayFile extends FileInfo {
  icon?: { text: string; color: string };
  active: boolean;
}

export interface SidebarModel {
  groups: SidebarGroup<DisplayFile>[];
  icons: typeof icons;
  font?: string;
  showFileBars: boolean;
  mix: boolean;
}

export interface FolderUpdate {
  folderIds: string[];
  expanded: boolean;
}
