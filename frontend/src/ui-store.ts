import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export type InventoryItem = { key: string; name: string; icon: string; description: string; quantity: number };
export type UserSummary = { username: string; isGuest: boolean };
export type UiState =
  | { view: 'none' }
  | { view: 'auth'; user: UserSummary | null }
  | { view: 'settings'; user: UserSummary; music: boolean; sound: boolean }
  | { view: 'password'; user: UserSummary }
  | { view: 'inventory'; items: InventoryItem[] };

let state: UiState = { view: 'none' };
const listeners = new Set<() => void>();
function update(next: UiState) {
  state = next;
  for (const listener of listeners) listener();
}

export const sudokuUi = {
  openAuth(user: UserSummary | null) { update({ view: 'auth', user }); },
  openSettings(user: UserSummary, music: boolean, sound: boolean) { update({ view: 'settings', user, music, sound }); },
  openPassword(user: UserSummary) { update({ view: 'password', user }); },
  openInventory(items: InventoryItem[]) { update({ view: 'inventory', items }); },
  close() { update({ view: 'none' }); },
  closeInventory() { if (state.view === 'inventory') flushSync(() => update({ view: 'none' })); }
};

export function useUiState() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; }, () => state);
}
