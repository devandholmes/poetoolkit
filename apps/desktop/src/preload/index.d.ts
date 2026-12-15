import type { PoeToolkitDesktopApi } from '../main/ipc-contract.js';

declare global {
  interface Window {
    poetoolkit: PoeToolkitDesktopApi;
  }
}

export {};
