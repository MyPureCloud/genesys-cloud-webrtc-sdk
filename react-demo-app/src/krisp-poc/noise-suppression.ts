import type { IAudioProcessor } from 'genesys-cloud-webrtc-sdk';

/*
 * Vendor-neutral half of the POC: everything here would be the same for Krisp, Iris or any other
 * Web Audio based noise suppression vendor. Only `NoiseSuppressionVendor` is vendor specific.
 */

export interface VendorNodeEvents {
  onReady: () => void;
  onError: (error: unknown) => void;
  onBufferOverflow: (detail: unknown) => void;
  onStats: (stats: unknown) => void;
}

export interface VendorNode {
  node: AudioNode;
  setEnabled: (enabled: boolean) => void;
  setLevel?: (level: number) => void;
  /* Whether the vendor's stronger mode (Krisp BVC) actually engaged for this input. */
  isAdvancedModeActive?: () => boolean;
  dispose: () => void;
}

export interface NoiseSuppressionVendor {
  readonly id: string;
  readonly description: string;
  load: () => Promise<void>;
  createNode: (audioContext: AudioContext, input: MediaStream, events: VendorNodeEvents) => Promise<VendorNode>;
  destroy: () => void;
}

export type ProcessorState = 'idle' | 'loading' | 'ready' | 'failed' | 'destroyed';

export interface PipelineInfo {
  id: number;
  micLabel: string;
  sampleRate: number;
  createdAt: number;
  readyAfterMs?: number;
  state: 'starting' | 'running' | 'error' | 'ended';
  advancedModeActive?: boolean;
  bufferOverflows: number;
  error?: string;
  stats?: unknown;
  /* The SDK's own mic tracks, kept to show what it does with them (see README, "SDK gaps"). */
  sourceTracks: MediaStreamTrack[];
  sourceLeftLiveAtTeardown?: boolean;
}

interface Pipeline {
  info: PipelineInfo;
  inputs: MediaStreamTrack[];
  source: MediaStreamAudioSourceNode;
  vendorNode: VendorNode;
}

const READY_TIMEOUT_MS = 5000;

export class NoiseSuppressionProcessor extends EventTarget implements IAudioProcessor {
  readonly id = crypto.randomUUID();
  state: ProcessorState = 'idle';
  error?: string;
  loadTimeMs?: number;
  enabled = true;
  level = 100;
  pipelines: PipelineInfo[] = [];

  private audioContext?: AudioContext;
  private initPromise?: Promise<void>;
  private live = new Map<MediaStreamTrack, Pipeline>();
  private nextPipelineId = 1;

  constructor(readonly vendor: NoiseSuppressionVendor) {
    super();
  }

  get name(): string {
    return `noise-suppression:${this.vendor.id}`;
  }

  /* The SDK calls init() without awaiting it and process() awaits it too, so it only ever runs once. */
  init(): Promise<void> {
    this.initPromise ??= this.start();
    return this.initPromise;
  }

  private async start(): Promise<void> {
    const startedAt = performance.now();
    this.setState('loading');
    try {
      await this.vendor.load();
      this.audioContext = new AudioContext();
      this.loadTimeMs = Math.round(performance.now() - startedAt);
      this.setState('ready');
    } catch (error) {
      this.error = String(error);
      console.error(`[${this.name}] failed to load; calls will use the raw mic`, error);
      this.setState('failed');
    }
  }

  async process(stream: MediaStream): Promise<MediaStream> {
    await this.init();
    const audioContext = this.audioContext;
    if (this.state !== 'ready' || !audioContext) {
      return stream;
    }
    await audioContext.resume();

    const sourceTracks = stream.getAudioTracks();
    /*
     * Clones, so the graph keeps running when the SDK stops the original right after a device
     * switch (base-session-handler `updateOutgoingMedia()`).
     */
    const inputs = sourceTracks.map(track => track.clone());
    const input = new MediaStream(inputs);
    const info: PipelineInfo = {
      id: this.nextPipelineId++,
      micLabel: sourceTracks[0]?.label ?? 'unknown',
      sampleRate: audioContext.sampleRate,
      createdAt: Date.now(),
      state: 'starting',
      bufferOverflows: 0,
      sourceTracks
    };
    this.pipelines = [...this.pipelines, info];
    this.changed();

    const startedAt = performance.now();
    let markReady!: () => void;
    const ready = new Promise<void>(resolve => (markReady = resolve));

    let vendorNode: VendorNode | undefined;
    let isReady = false;
    /* Runs once both the node exists and the vendor says it's ready, in whichever order they happen. */
    const onRunning = () => {
      if (!vendorNode || !isReady) {
        return;
      }
      info.readyAfterMs = Math.round(performance.now() - startedAt);
      info.state = 'running';
      info.advancedModeActive = vendorNode.isAdvancedModeActive?.();
      vendorNode.setEnabled(this.enabled);
      vendorNode.setLevel?.(this.level);
      markReady();
      this.changed();
    };

    try {
      vendorNode = await this.vendor.createNode(audioContext, input, {
        onReady: () => {
          isReady = true;
          onRunning();
        },
        onError: error => {
          info.state = 'error';
          info.error = JSON.stringify(error);
          console.error(`[${this.name}] pipeline ${info.id} error`, error);
          this.changed();
        },
        onBufferOverflow: detail => {
          info.bufferOverflows++;
          console.warn(`[${this.name}] pipeline ${info.id} buffer overflow`, detail);
          this.changed();
        },
        onStats: stats => {
          info.stats = stats;
          this.changed();
        }
      });
    } catch (error) {
      console.error(`[${this.name}] could not create a filter; sending the raw mic`, error);
      inputs.forEach(track => track.stop());
      info.state = 'error';
      info.error = String(error);
      this.changed();
      return stream;
    }
    onRunning();

    const source = audioContext.createMediaStreamSource(input);
    const destination = audioContext.createMediaStreamDestination();
    source.connect(vendorNode.node).connect(destination);
    const [processedTrack] = destination.stream.getAudioTracks();
    this.live.set(processedTrack, { info, inputs, source, vendorNode });

    /*
     * Wait for the model so the far end doesn't hear unfiltered audio, but not long enough for a
     * slow model download to hold up the call. Until it's ready the node passes audio through.
     */
    const timedOut = await Promise.race([
      ready.then(() => false),
      new Promise<boolean>(resolve => setTimeout(() => resolve(true), READY_TIMEOUT_MS))
    ]);
    if (timedOut) {
      console.warn(`[${this.name}] pipeline ${info.id} not ready after ${READY_TIMEOUT_MS}ms; audio is unfiltered until it is`);
    }

    /*
     * The SDK ends a call by stopping the processed track, and stop() on a
     * MediaStreamAudioDestinationNode track fires no 'ended'. Hooking stop() is the only way to
     * know the call is over.
     */
    const stop = processedTrack.stop.bind(processedTrack);
    processedTrack.stop = () => {
      stop();
      this.release(processedTrack);
    };

    return destination.stream;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.live.forEach(({ vendorNode, info }) => info.state === 'running' && vendorNode.setEnabled(enabled));
    this.changed();
  }

  setLevel(level: number): void {
    this.level = level;
    this.live.forEach(({ vendorNode, info }) => info.state === 'running' && vendorNode.setLevel?.(level));
    this.changed();
  }

  private release(processedTrack: MediaStreamTrack): void {
    const pipeline = this.live.get(processedTrack);
    if (!pipeline) {
      return;
    }
    this.live.delete(processedTrack);
    const { info, inputs, source, vendorNode } = pipeline;
    source.disconnect();
    vendorNode.node.disconnect();
    vendorNode.dispose();
    inputs.forEach(track => track.stop());

    /*
     * POC workaround: the SDK only stops the processed track, so the original mic would stay open
     * after the call. This also stops a consumer's `defaults.audioStream`, which the SDK keeps alive
     * on purpose, so the real fix belongs in the SDK.
     */
    info.sourceLeftLiveAtTeardown = info.sourceTracks.some(track => track.readyState === 'live');
    if (info.sourceLeftLiveAtTeardown) {
      console.warn(`[${this.name}] pipeline ${info.id}: the SDK left the source mic live; stopping it`);
      info.sourceTracks.forEach(track => track.stop());
    }
    info.state = 'ended';
    this.changed();
  }

  async destroy(): Promise<void> {
    [...this.live.keys()].forEach(track => track.stop());
    this.vendor.destroy();
    await this.audioContext?.close().catch(() => {});
    this.audioContext = undefined;
    this.setState('destroyed');
  }

  private setState(state: ProcessorState): void {
    this.state = state;
    this.changed();
  }

  /* Gives React a new snapshot to render (see `useProcessorSnapshot`). */
  private changed(): void {
    this.pipelines = [...this.pipelines];
    this.dispatchEvent(new Event('change'));
  }
}
