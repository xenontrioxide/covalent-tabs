import type { Memento } from 'vscode';

function chooseLeastUsedSlot(usage: readonly number[]): number {
  const minimumUsage = Math.min(...usage);
  const leastUsedSlots: number[] = [];

  for (const [slot, count] of usage.entries()) {
    if (count === minimumUsage) {
      leastUsedSlots.push(slot);
    }
  }

  const slot = leastUsedSlots[Math.floor(Math.random() * leastUsedSlots.length)];
  if (slot === undefined) {
    throw new Error('Covalent Tabs needs at least one palette color');
  }
  return slot;
}

export class Palette {
  private readonly slots: Map<string, number>;

  constructor(
    private readonly state: Memento,
    private readonly size: number
  ) {
    this.slots = new Map(state.get<[string, number][]>('palette', []));
  }

  assign(ids: string[]): void {
    const usage = Array<number>(this.size).fill(0);
    const pending: string[] = [];
    for (const id of ids) {
      const slot = this.slots.get(id);
      const count = slot === undefined ? undefined : usage[slot];
      if (slot !== undefined && count !== undefined) {
        usage[slot] = count + 1;
      } else {
        pending.push(id);
      }
    }

    for (const id of pending) {
      const slot = chooseLeastUsedSlot(usage);
      this.slots.set(id, slot);
      usage[slot] = (usage[slot] ?? 0) + 1;
    }

    if (pending.length > 0) {
      const entries = Array.from(this.slots.entries());
      this.state.update('palette', entries).then(undefined, (error: unknown) => {
        console.error('Covalent Tabs failed to save the color palette', error);
      });
    }
  }

  token(id: string): string {
    return 'covalentTabs.group' + (1 + (this.slots.get(id) ?? 0));
  }
}
