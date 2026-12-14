import type { IAudioProcessor } from 'genesys-cloud-webrtc-sdk';
import { KrispVendor, KrispVendorOptions } from './krisp-vendor';
import { NoiseSuppressionProcessor } from './noise-suppression';

const STORAGE_KEY = 'krisp-poc-options';

export function loadKrispOptions(): KrispVendorOptions {
  try {
    return { model: 'nc-pro', ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return { model: 'nc-pro' };
  }
}

export function createKrispProcessor(options: KrispVendorOptions = loadKrispOptions()): NoiseSuppressionProcessor {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  return new NoiseSuppressionProcessor(new KrispVendor(options));
}

/* The demo's `src/audioProcessor.local.ts` hook expects a default-exported factory. */
export default async (): Promise<IAudioProcessor> => createKrispProcessor();
