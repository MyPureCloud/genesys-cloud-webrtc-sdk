# Krisp noise suppression POC (STREAM-2965)

Runs outbound softphone audio through Krisp's browser SDK (v2.4.0) using the SDK's existing
`IAudioProcessor` hook, and adds a panel to the Softphone card for trying it out on live calls.
It's split the way a multi-vendor version could be:

| File | What it is |
|---|---|
| `noise-suppression.ts` | Vendor-neutral `IAudioProcessor`: one Web Audio pipeline per outbound stream, ready timeout, teardown, live on/off and level, state for the UI. Would be the same for Iris or any other Web Audio vendor. |
| `krisp-vendor.ts` | The only Krisp-specific code. Implements `NoiseSuppressionVendor`, declares the slice of Krisp's API it uses, and loads Krisp at runtime from a URL. |
| `index.ts` | Factory, and the default export the demo's `audioProcessor.local.ts` hook expects. |
| `KrispPanel.tsx` | Demo UI. |

No Krisp code is committed or bundled: Krisp is licensed and isn't on npm, so the adapter
fetches `krispsdk.mjs` and its models at runtime, the way a public vendor-neutral package would.

## Setup

1. Get the **RTC Browser SDK** (standard build, not Split WASM) from the Krisp Developers Portal and
   unzip it.
2. Serve its `dist/` at `react-demo-app/public/krisp/` (gitignored). A symlink works:
   ```sh
   ln -s /path/to/krisp-rtc-browser-sdk-v2.4.0/dist react-demo-app/public/krisp
   ```
   To load it from somewhere else (for example a CDN, to test cross-origin hosting), set
   `VITE_KRISP_BASE_URL` to a URL ending in `/`.
3. Create `react-demo-app/src/audioProcessor.local.ts` (gitignored):
   ```ts
   export { default } from './krisp-poc';
   ```
4. `npm run build` at the SDK root, then `npm run dev` in `react-demo-app`, and log in.

The Softphone card then shows the generic Audio Processor card and the Krisp panel. Without the
local file, neither renders and the demo behaves as before.

## What to try

- **On/off and level** apply to calls in progress, for A/B listening on a live call. Off is Krisp's
  pass-through, not a renegotiation.
- **Model**: NC pro, medium or lite, and BVC (background *voice* cancellation) pro or lite.
  Krisp chooses NC vs BVC when its SDK is constructed, so changing model rebuilds the processor
  (only possible with no calls up). BVC only engages on headsets in Krisp's allow-list
  (`assets/bvc-allowed.txt`); the "BVC active" column shows whether it did. "Force BVC" overrides it.
- **Pipelines** table, one row per outbound stream: time from filter creation to model ready,
  buffer overflows (choppy audio under CPU load), Krisp's session stats, and what the SDK did with
  its own mic track.
- Switch mics mid-call, hold, mute, end the call, take two calls with LA > 1.
- The demo turns off the browser's echo cancellation, noise suppression and AGC. Krisp's
  WebRTC sample keeps echo cancellation on, and Krisp recommends AEC before NC, so try speakers vs a
  headset.

## SDK gaps the POC works around

The panel's "SDK's source mic" column is there to confirm these on real calls:

1. **The SDK leaves the mic open after a processed call.** It ends a call by stopping
   `session._outboundStream`, which is the processed stream, so the original getUserMedia track stays
   live. The POC stops it at teardown and reports "left live by SDK". That would also stop a
   consumer's `defaults.audioStream`, so the real fix is in the SDK (end the source via
   `media.getSourceTrack()`).
2. **A mid-call mic switch stops the processor's input.** `updateOutgoingMedia()` stops the original
   audio tracks right after `process()` returns. A processor fed the original track goes silent, so
   the POC feeds Krisp clones. The column shows "stopped by SDK while call runs" when this happens.
3. **The far end can hear unfiltered audio** while a model loads. `process()` waits up to 5 s for
   Krisp's ready event, then sends audio through unfiltered until the model is ready. The
   "Ready after" column shows how long that takes, cold and with models cached.

## Removing it

Delete `src/krisp-poc/`, the `KrispPanel` import and line in `src/components/Softphone.tsx`, the
`public/krisp` entry in `.gitignore`, and your local `src/audioProcessor.local.ts` and
`public/krisp`.
