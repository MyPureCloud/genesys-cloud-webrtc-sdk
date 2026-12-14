import { store } from './store';
import { IInteractionLogEntry, ISdkErrorSignal } from './features/sdkSignalsSlice';

// SDK signals for browser tests, read from `window.sdkSignals` instead of the page. Nothing is rendered.
export interface ISdkSignalsSnapshot {
  connected: boolean;
  lastError: ISdkErrorSignal | null;
  interactionLog: IInteractionLogEntry[];
}

declare global {
  interface Window {
    sdkSignals?: ISdkSignalsSnapshot;
  }
}

function snapshot(): ISdkSignalsSnapshot {
  const { connected, lastError, interactionLog } = store.getState().sdkSignals;
  return { connected, lastError, interactionLog };
}

export function exposeSdkSignals(): void {
  let previous = store.getState().sdkSignals;
  window.sdkSignals = snapshot();
  store.subscribe(() => {
    const current = store.getState().sdkSignals;
    if (current === previous) return;
    previous = current;
    window.sdkSignals = snapshot();
  });
}
