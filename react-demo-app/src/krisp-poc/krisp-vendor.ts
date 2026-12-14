import type { NoiseSuppressionVendor, VendorNode, VendorNodeEvents } from './noise-suppression';

/*
 * The parts of Krisp's API (`dist/krispsdk.d.ts`, v2.4.0) the POC uses. Declared here instead of
 * imported so this repo builds without Krisp's licensed package.
 */
interface KrispFilterNode extends AudioWorkletNode {
  enable: () => void;
  disable: () => void;
  isBVCEnabled: () => boolean;
  setNoiseSuppressionLevel: (level: number) => void;
  dispose: () => void;
}

interface KrispSdkInstance {
  init: () => Promise<void>;
  createNoiseFilter: (
    props: { audioContext: AudioContext; stream: MediaStream; enableOnceReady?: boolean; forceAllowBVC?: boolean },
    onReady?: EventListener,
    onDispose?: EventListener
  ) => Promise<KrispFilterNode>;
  dispose: () => void;
}

interface KrispSdkClass {
  new (options: { params: Record<string, unknown> }): KrispSdkInstance;
  isSupported: () => boolean;
}

export type KrispModel = 'nc-pro' | 'nc-med' | 'nc-lite' | 'bvc-pro' | 'bvc-lite';

export const KRISP_MODELS: Record<KrispModel, { label: string; file: string; bvc: boolean }> = {
  'nc-pro': { label: 'Noise cancellation (pro)', file: 'krisp-nc-o-pro-v1.1.0.kef', bvc: false },
  'nc-med': { label: 'Noise cancellation (medium)', file: 'krisp-nc-o-med-v7.0.1.kef', bvc: false },
  'nc-lite': { label: 'Noise cancellation (lite)', file: 'krisp-nc-o-lite-v1.0.1.kef', bvc: false },
  'bvc-pro': { label: 'Background voice cancellation (pro)', file: 'krisp-bvc-o-pro-v4.0.2.kef', bvc: true },
  'bvc-lite': { label: 'Background voice cancellation (lite)', file: 'krisp-bvc-o-lite-v4.0.1.kef', bvc: true }
};

const NARROWBAND_MODEL = 'krisp-nc-o-nb-v2.0.1.kef';

export interface KrispVendorOptions {
  model: KrispModel;
  /* BVC only engages on headsets in Krisp's allow-list unless this is set. */
  forceBvc?: boolean;
}

/*
 * Where Krisp's dist/ is served from. Defaults to the demo's public/krisp/ (gitignored); set
 * VITE_KRISP_BASE_URL to try another origin, e.g. a CDN.
 */
function krispBaseUrl(): string {
  return import.meta.env.VITE_KRISP_BASE_URL ?? new URL('krisp/', document.baseURI).href;
}

export class KrispVendor implements NoiseSuppressionVendor {
  readonly id = 'krisp';
  private sdk?: KrispSdkInstance;

  constructor(readonly options: KrispVendorOptions) {}

  get description(): string {
    return KRISP_MODELS[this.options.model].label;
  }

  async load(): Promise<void> {
    const base = krispBaseUrl();
    const asset = (path: string) => new URL(path, base).href;
    const { default: KrispSDK } = (await import(/* @vite-ignore */ asset('krispsdk.mjs'))) as { default: KrispSdkClass };

    if (!KrispSDK.isSupported()) {
      throw new Error('Krisp does not support this browser');
    }

    const model = KRISP_MODELS[this.options.model];
    const modelUrl = { url: asset(`models/${model.file}`), preload: true };
    this.sdk = new KrispSDK({
      params: {
        useBVC: model.bvc,
        enableSessionStats: true,
        sessionStatsIntervalMS: 2000,
        logProcessStats: false,
        debugLogs: false,
        models: {
          model8: asset(`models/${NARROWBAND_MODEL}`),
          ...(model.bvc ? { modelBVC: modelUrl } : { modelNC: modelUrl })
        },
        ...(model.bvc && { bvc: { allowedDevices: asset('assets/bvc-allowed.txt') } })
      }
    });
    await this.sdk.init();
  }

  async createNode(audioContext: AudioContext, input: MediaStream, events: VendorNodeEvents): Promise<VendorNode> {
    if (!this.sdk) {
      throw new Error('Krisp is not loaded');
    }

    const filter = await this.sdk.createNoiseFilter(
      { audioContext, stream: input, enableOnceReady: false, forceAllowBVC: this.options.forceBvc },
      () => events.onReady()
    );
    filter.addEventListener('error', e => events.onError((e as MessageEvent).data));
    filter.addEventListener('buffer_overflow', e => events.onBufferOverflow((e as MessageEvent).data));
    filter.addEventListener('session_stats', e => events.onStats((e as MessageEvent).data));

    return {
      node: filter,
      setEnabled: enabled => (enabled ? filter.enable() : filter.disable()),
      setLevel: level => filter.setNoiseSuppressionLevel(level),
      isAdvancedModeActive: () => filter.isBVCEnabled(),
      dispose: () => filter.dispose()
    };
  }

  destroy(): void {
    this.sdk?.dispose();
    this.sdk = undefined;
  }
}
