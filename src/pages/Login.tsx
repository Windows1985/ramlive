import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import { errorMessage } from '../util';

export default function Login() {
  const { linkNotice } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setError(error.message === 'Email not confirmed'
        ? 'Please confirm your email first. Check your inbox for the link.'
        : errorMessage(error));
      setBusy(false);
    }
    // On success the auth listener switches to the app.
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="brand brand-large">RamLive</h1>
        <p className="muted">Predict games with free coins. Coins have no value.</p>
        {linkNotice && <p className="notice">{linkNotice}</p>}
        <form onSubmit={submit} className="form">
          <label className="field">
            <span>Email</span>
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" autoComplete="current-password" required value={password}
              onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </form>
        <p className="muted auth-switch">
          New here? <Link to="/signup">Create an account</Link>
        </p>
      </div>
    </div>
  );
}
