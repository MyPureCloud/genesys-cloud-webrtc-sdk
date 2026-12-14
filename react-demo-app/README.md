# Genesys Cloud WebRTC SDK Demo App

### Overview

This application is intended to demonstrate various functionalities of the WebRTC SDK and be a tool for testing, debugging, and development. The application was built using React, TypeScript, and Vite.


**The application is currently a work in progress and does not support all SDK functionality**

Implemented functionality:
- WebRTC Softphone (inbound/outbound)
- Media/device management
- Video conferences: join a room by JID and show the customer's video

In progress or missing:
- Screenshare

### Signals for automated tests
Browser tests read SDK state from `window.sdkSignals`; it is not shown in the UI. It is set when the app loads, including on the sign-in screen, and replaced with a new object whenever a signal changes:

| Field | Meaning |
|---|---|
| `connected` | `true` after the SDK `connected` event; `false` initially and after `disconnected`. |
| `lastError` | `{ type, message }` of the last `sdkError`, replaced by each new error; `null` before any. |
| `interactionLog` | One entry per completed call: `conversationId`, `sessionType` (`softphone` or `collaborateVideo`), `endReason` (the `sessionEnded` reason condition, such as `success`), `finalState` (the call state, such as `disconnected`, for a softphone call; `ended` for a video session) and `recordedAt`. `endReason` and `finalState` are `null` when the SDK did not supply them. |

A softphone call is logged when it leaves the SDK's `conversationUpdate` (in `removed`), taking its end reason from the `sessionEnded` of the same session; a video session is logged at its `sessionEnded`. Active calls are not logged, and the log is cleared on reload.

The video view uses these `data-testid` values:

| Selector | Meaning |
|---|---|
| `video-session` | `data-state="active"` while a video session (`collaborateVideo`) runs, `"none"` otherwise. |
| `customer-video` | The `<video>` element the SDK video session handler attaches the customer's video to (`acceptSession({ videoElement })`); hidden while `video-session` is `none`. |
| `video-room-jid`, `video-join` | Room JID input and the button that calls `startVideoConference`; disabled while a join is pending or a session is active. The view shows one video session; another `collaborateVideo` session started meanwhile is not accepted. |

### Authentication
Pick an environment and log in with Genesys Cloud (OAuth PKCE via `purecloud-platform-client-v2`). The token is saved in local storage per environment, so later visits sign in automatically until you log out or the token expires, at which point the app sends you back through login.
### Installation & Local Development
```
cd react-demo-app
npm install
npm run dev
```

If testing locally made changes within the SDK, you must build the SDK first.
```sh
# SDK
npm run build
# Demo app
cd react-demo-app
npm install
npm run dev
```


### Audio processor testing
Audio processors such as Iris are licensed and are not part of the published demo. To test one locally, install it without saving it to `package.json` and create `src/audioProcessor.local.ts` (gitignored), which default-exports a function returning an `IAudioProcessor`:
```ts
// src/audioProcessor.local.ts
import { GenesysIrisClient } from 'genesys-iris-client';
import licenseText from './assets/iris.lic?raw';
import keyText from './assets/iris.key?raw';

export default async () => new GenesysIrisClient({ company: 'GENESYS_TEST', key: keyText, license: licenseText, team: 'Dev Team', user: 'Dev' });
```
```sh
npm install --no-save ../../genesys-iris-sdk/genesys-iris-client-<version>.tgz
```

### CDN
`npm run build:demo` (from the SDK root, after `npm run build`) builds this app into `dist/demo/`, which the pipeline deploys to `developercenter-cdn/webrtc-sdk/demo/` on the apps CDN:

- dev: https://apps.inindca.com/developercenter-cdn/webrtc-sdk/demo/
- test: https://apps.inintca.com/developercenter-cdn/webrtc-sdk/demo/
- prod: https://apps.mypurecloud.com/developercenter-cdn/webrtc-sdk/demo/

These URLs are registered as redirect URIs on the demo's OAuth client; logging in from any other path will be rejected. `sdk-cdn.<env>.com/webrtc-sdk/demo/` is a legacy bucket the pipeline no longer deploys to.
