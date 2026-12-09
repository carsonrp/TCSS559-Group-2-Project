import { FormEvent, useState } from 'react';
import { setSession } from '../api/auth';
import { login } from '../api/meetings';
// Shared .btn, .field and .form-error styles.
import '../Calendar/Calendar.css';
import './Login.css';

export default function LoginPage({ notice }: { notice?: string | null }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      setSession(await login(email.trim(), password));
    } catch (err) {
      setError((err as Error).message || 'Sign-in failed');
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit} noValidate>
        <h2>Sign in</h2>
        <p className="login-subtitle">Use your MeetingLoop account to see the team calendar.</p>

        {notice && !error && <p className="login-notice" role="status">{notice}</p>}

        <label className="field">
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}

        <button
          type="submit"
          className="btn btn-primary login-submit"
          disabled={submitting || !email.trim() || !password}
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
