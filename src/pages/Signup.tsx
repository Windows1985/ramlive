import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase';
import { errorMessage } from '../util';

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

export default function Signup() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!USERNAME_RE.test(name)) {
      setError('Username must be 3–20 letters, numbers or underscores.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { data: available, error: checkErr } = await supabase.rpc('username_available', { p_username: name });
      if (checkErr) throw checkErr;
      if (!available) {
        setError('That username is taken.');
        return;
      }
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { username: name },
          emailRedirectTo: window.location.origin + import.meta.env.BASE_URL,
        },
      });
      if (error) {
        throw error.message.includes('Database error')
          ? new Error('Could not create the account. The username may have just been taken.')
          : error;
      }
      // With email confirmation on, there is no session yet.
      if (!data.session) setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1 className="brand brand-large">Check your email</h1>
          <p className="muted">
            We sent a confirmation link to <strong>{sentTo}</strong>. Open it to activate your account, then log in.
          </p>
          <Link to="/login" className="btn btn-secondary btn-block">Back to log in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="brand brand-large">Create account</h1>
        <p className="muted">You start with 1,000 free coins. Coins can't be bought or cashed out.</p>
        <form onSubmit={submit} className="form">
          <label className="field">
            <span>Username</span>
            <input autoComplete="username" required minLength={3} maxLength={20} value={username}
              onChange={(e) => setUsername(e.target.value)} />
            <small className="muted">3–20 letters, numbers or underscores. Shown on the leaderboard.</small>
          </label>
          <label className="field">
            <span>Email</span>
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" autoComplete="new-password" required minLength={8} value={password}
              onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <button className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Creating account…' : 'Sign up'}
          </button>
        </form>
        <p className="muted auth-switch">
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </div>
    </div>
  );
}
