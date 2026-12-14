import { useEffect, useReducer, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { GuxButton, GuxStatusIndicatorBeta } from 'genesys-spark-components-react';
import Card from '../components/Card';
import { RootState } from '../types/store';
import { setAudioProcessor } from '../features/audioProcessorSlice';
import { createKrispProcessor } from './index';
import { KRISP_MODELS, KrispModel, KrispVendor } from './krisp-vendor';
import { NoiseSuppressionProcessor, PipelineInfo, ProcessorState } from './noise-suppression';
import './KrispPanel.css';

const STATE_ACCENT: Record<ProcessorState, 'success' | 'info' | 'warning' | 'error'> = {
  idle: 'info',
  loading: 'warning',
  ready: 'success',
  failed: 'error',
  destroyed: 'info'
};

/* Re-renders on every processor change, and once a second so track states stay current. */
function useProcessorUpdates(processor?: NoiseSuppressionProcessor): void {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!processor) {
      return;
    }
    processor.addEventListener('change', rerender);
    const timer = setInterval(rerender, 1000);
    return () => {
      processor.removeEventListener('change', rerender);
      clearInterval(timer);
    };
  }, [processor]);
}

export default function KrispPanel() {
  const dispatch = useDispatch();
  const sdk = useSelector((state: RootState) => state.sdk.sdk);
  const current = useSelector((state: RootState) => state.audioProcessor.audioProcessor);
  const processor = current instanceof NoiseSuppressionProcessor ? current : undefined;
  const vendor = processor?.vendor instanceof KrispVendor ? processor.vendor : undefined;
  const [model, setModel] = useState<KrispModel>(vendor?.options.model ?? 'nc-pro');
  const [forceBvc, setForceBvc] = useState(!!vendor?.options.forceBvc);
  useProcessorUpdates(processor);

  if (!processor || !vendor) {
    return null;
  }

  const livePipelines = processor.pipelines.filter(p => p.state !== 'ended');

  /* Krisp picks NC vs BVC when the SDK is constructed, so changing models means a new processor. */
  async function applyModel() {
    await processor?.destroy();
    const next = createKrispProcessor({ model, forceBvc });
    (sdk as unknown as { audioProcessor: { setAudioProcessor: (p: NoiseSuppressionProcessor) => void } })
      .audioProcessor.setAudioProcessor(next);
    dispatch(setAudioProcessor(next));
  }

  return (
    <Card className="krisp-poc-card">
      <h3>Krisp Noise Suppression</h3>
      <GuxStatusIndicatorBeta accent={STATE_ACCENT[processor.state]}>
        <span>
          {processor.state}
          {processor.loadTimeMs !== undefined && ` (loaded in ${processor.loadTimeMs} ms)`}
        </span>
      </GuxStatusIndicatorBeta>
      {processor.error && <p className="krisp-poc-error">{processor.error}</p>}

      <fieldset className="krisp-poc-controls">
        <legend>Live controls (apply to active calls)</legend>
        <label>
          <input
            type="checkbox"
            checked={processor.enabled}
            onChange={e => processor.setEnabled(e.target.checked)}
          />
          Suppression on
        </label>
        <label>
          Level {processor.level}
          <input
            type="range"
            min={0}
            max={100}
            value={processor.level}
            onChange={e => processor.setLevel(Number(e.target.value))}
          />
        </label>
      </fieldset>

      <fieldset className="krisp-poc-controls" disabled={livePipelines.length > 0}>
        <legend>Model {livePipelines.length > 0 && '(end calls to change)'}</legend>
        <select value={model} onChange={e => setModel(e.target.value as KrispModel)}>
          {Object.entries(KRISP_MODELS).map(([id, { label }]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
        {KRISP_MODELS[model].bvc && (
          <label>
            <input type="checkbox" checked={forceBvc} onChange={e => setForceBvc(e.target.checked)} />
            Force BVC on devices outside Krisp's allow-list
          </label>
        )}
        <GuxButton accent="secondary" onClick={() => applyModel()}>
          Reload with this model
        </GuxButton>
        <span className="krisp-poc-hint">Running: {vendor.description}{vendor.options.forceBvc && ', BVC forced'}</span>
      </fieldset>

      <h4>Pipelines (one per outbound audio stream)</h4>
      {processor.pipelines.length === 0 ? (
        <p className="krisp-poc-hint">None yet. Place or answer a call.</p>
      ) : (
        <table className="krisp-poc-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Mic</th>
              <th>State</th>
              <th>Ready after</th>
              <th>BVC active</th>
              <th>Overflows</th>
              <th>SDK's source mic</th>
              <th>Stats</th>
            </tr>
          </thead>
          <tbody>
            {[...processor.pipelines].reverse().map(p => <PipelineRow key={p.id} pipeline={p} />)}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function PipelineRow({ pipeline: p }: { pipeline: PipelineInfo }) {
  return (
    <tr>
      <td>{p.id}</td>
      <td>{p.micLabel}<br /><span className="krisp-poc-hint">{p.sampleRate} Hz</span></td>
      <td>{p.state}{p.error && <><br /><span className="krisp-poc-error">{p.error}</span></>}</td>
      <td>{p.readyAfterMs !== undefined ? `${p.readyAfterMs} ms` : '…'}</td>
      <td>{p.advancedModeActive === undefined ? '…' : p.advancedModeActive ? 'yes' : 'no'}</td>
      <td>{p.bufferOverflows}</td>
      <td>{sourceMicStatus(p)}</td>
      <td><pre className="krisp-poc-stats">{p.stats ? JSON.stringify(p.stats, null, 1) : '…'}</pre></td>
    </tr>
  );
}

/* Shows what the SDK did with its own mic track; see README, "SDK gaps". */
function sourceMicStatus(p: PipelineInfo): string {
  if (p.state === 'ended') {
    return p.sourceLeftLiveAtTeardown ? 'left live by SDK (stopped by POC)' : 'stopped by SDK';
  }
  const live = p.sourceTracks.some(track => track.readyState === 'live');
  return live ? 'live' : 'stopped by SDK while call runs';
}
