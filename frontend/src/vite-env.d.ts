/// <reference types="vite/client" />

declare module '*.html?raw' {
  const html: string;
  export default html;
}

declare global {
  interface Window {
    __SUDOKU_BOOTSTRAP: {
      users: Record<string, unknown>[];
      legacyUsers: Record<string, unknown>[];
      user: Record<string, unknown> | null;
    };
    SudokuApi: {
      invalidateSession(message: string): void;
      register(username: string, password: string): Promise<Record<string, unknown>>;
      login(username: string, password: string): Promise<Record<string, unknown>>;
      guest(legacyUser?: Record<string, unknown> | null): Promise<Record<string, unknown>>;
      saveUser(user: Record<string, unknown>): void;
      flushProfile(): Promise<void>;
      changePassword(oldPassword: string, newPassword: string): Promise<void>;
      logout(): Promise<void>;
      getLeaderboard(): Promise<Record<string, unknown>[]>;
      consumeLegacyUser(id: string): void;
    };
    SudokuUi: typeof import('./ui-store').sudokuUi;
    SudokuGame: {
      acceptUser(user: Record<string, unknown>, registered: boolean): void;
      showAuth(): void;
      toggleMusic(): void;
      toggleSound(): void;
      inventoryBack(): void;
      openShop(): void;
      logout(): Promise<void>;
      toast(message: string): void;
      refreshConnection(): void;
    };
  }
}

export {};
