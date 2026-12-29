interface SidebarState {
  collapsed: string[];
}

declare function acquireVsCodeApi(): {
  getState(): SidebarState | undefined;
  setState(state: SidebarState): void;
  postMessage(message: { action: string; key?: string }): void;
};
