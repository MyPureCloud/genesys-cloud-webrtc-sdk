import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import platformClient from 'purecloud-platform-client-v2';
import useSdk from './useSdk';
import { setAuthStatus, setAuthLoading, setAuthError } from '../features/authSlice';

const clientId = '2e10c888-5261-45b9-ac32-860a1e67eff8';

// The app is served from a sub-path on the CDN (e.g. /webrtc-sdk/demo/), not the origin root.
const appBaseUrl = new URL('./', window.location.href).href;

export const environments: { [envKey: string]: { uri: string } } = {
  dca: {
    uri: 'inindca.com',
  },
  tca: {
    uri: 'inintca.com',
  },
  'pca-us': {
    uri: 'mypurecloud.com',
  },
};

const envStorageKey = 'sdk_test_env';

let isAuthInitialized = false;

export function getSavedEnv(): string | undefined {
  const envKey = localStorage.getItem(envStorageKey);
  return envKey && environments[envKey] ? envKey : undefined;
}

function getErrorMessage(err: unknown): string {
  return (err as { message?: string })?.message || String(err);
}

export default function useAuth() {
  const client = platformClient.ApiClient.instance;
  const dispatch = useDispatch();
  const { initWebrtcSDK } = useSdk();

  useEffect(() => {
    if (isAuthInitialized) return;
    isAuthInitialized = true;

    const urlParams = new URLSearchParams(window.location.search);

    if (urlParams.has('access_token')) {
      authenticateFromUrlToken();
    } else if (urlParams.has('code') || urlParams.has('error')) {
      const envKey = urlParams.get('state');
      if (envKey && environments[envKey]) {
        authenticateWithPkce(envKey);
      } else {
        history.replaceState(null, '', appBaseUrl);
        dispatch(setAuthError('Login redirect is missing a valid environment'));
      }
    } else {
      // A saved env means the user logged in before and didn't log out. The platform
      // client reuses its persisted token, or silently re-runs PKCE if it has expired.
      const savedEnv = getSavedEnv();
      if (savedEnv) {
        authenticateWithPkce(savedEnv);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function configureClient(envKey: string) {
    client.setEnvironment(environments[envKey].uri);
    // Per-env prefix so switching envs doesn't try one env's token against another.
    client.setPersistSettings(true, `webrtc_demo_${envKey}`);
  }

  async function authenticateWithPkce(envKey: string) {
    dispatch(setAuthError(undefined));
    dispatch(setAuthLoading(true));
    configureClient(envKey);

    try {
      // Resolves with a persisted or freshly exchanged token; otherwise it redirects to login.
      const authData = await client.loginPKCEGrant(clientId, appBaseUrl, { state: envKey });
      localStorage.setItem(envStorageKey, envKey);
      await postAuthentication(authData.accessToken, envKey);
    } catch (err) {
      console.error('PKCE authentication failed', err);
      localStorage.removeItem(envStorageKey);
      dispatch(setAuthError(getErrorMessage(err)));
      dispatch(setAuthLoading(false));
    }
  }

  async function authenticateFromUrlToken() {
    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get('access_token');
    const envKey = urlParams.get('env_key');
    history.replaceState(null, '', appBaseUrl);
    dispatch(setAuthError(undefined));
    dispatch(setAuthLoading(true));

    try {
      if (!token || !envKey || !environments[envKey]) {
        throw new Error('Token or env missing');
      }

      configureClient(envKey);
      client.setAccessToken(token);
      await new platformClient.TokensApi().getTokensMe();
      localStorage.setItem(envStorageKey, envKey);
      await postAuthentication(token, envKey);
    } catch (err) {
      console.error('Failed to auth with token', err);
      client.setAccessToken(undefined as unknown as string);
      dispatch(setAuthError(getErrorMessage(err)));
      dispatch(setAuthLoading(false));
    }
  }

  function logout() {
    const savedEnv = getSavedEnv();
    if (savedEnv) {
      configureClient(savedEnv);
      client.setAccessToken(undefined as unknown as string);
    }
    localStorage.removeItem(envStorageKey);
    window.location.href = appBaseUrl;
  }

  async function postAuthentication(token: string, envKey: string) {
    await initWebrtcSDK({
      token,
      environment: {
        uri: environments[envKey].uri,
        clientId
      },
    });
    dispatch(setAuthStatus(true));
    dispatch(setAuthLoading(false));
  }

  return {
    authenticateFromUrlToken,
    authenticateWithPkce,
    logout,
  };
}
