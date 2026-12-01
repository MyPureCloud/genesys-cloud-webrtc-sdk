import { useState } from 'react';
import './Auth.css';
import useAuth, { getSavedEnv } from '../hooks/useAuth';
import { GuxButton, GuxRadialLoading } from 'genesys-spark-components-react';
import Header from './Header';
import Card from './Card';
import { useSelector } from 'react-redux';
import { IAuthState } from '../features/authSlice';

export default function Auth() {
  const { authenticateWithPkce } = useAuth();
  const authLoading = useSelector((state: IAuthState) => state.auth.authLoading);
  const authError = useSelector((state: IAuthState) => state.auth.authError);
  const [env, setEnv] = useState(getSavedEnv() ?? 'dca');

  function logIn(): void {
    authenticateWithPkce(env);
  }

  const authSpinner = () => {
    if (authLoading) {
      return (
        <div className='auth-spinner'>
          <p>Authenticating</p>
          <GuxRadialLoading context='input'></GuxRadialLoading>
        </div>
      )
    }
  }

  const errorMessage = () => {
    if (authError) {
      return (
        <div className='auth-error'>
          <p>{authError}</p>
        </div>
      )
    }
  }

  return (
    <div className='auth-container'>
      <Header></Header>
      <Card className={undefined}>
        <div className="auth-content">
          <form>
            <div>
              <label htmlFor="env-selector">Environment:</label>
              <select name="environments" id="env-selector" value={env} onChange={(e) => setEnv(e.target.value)}>
                <option value="dca">DCA</option>
                <option value="tca">TCA</option>
                <option value="pca-us">Prod</option>
              </select>
            </div>
          <div className="auth-buttons">
            <GuxButton type="button" accent="primary" disabled={authLoading} onClick={logIn}>Log in with Genesys Cloud</GuxButton>
          </div>
          {errorMessage()}
          {authSpinner()}
          </form>
        </div>
      </Card>

    </div>
  )
}
