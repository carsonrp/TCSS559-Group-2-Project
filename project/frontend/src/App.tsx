import { useEffect, useRef, useState } from 'react';
import './App.css';
import './Login/Login.css';
import { clearSession, isAdmin, useSession } from './api/auth';
import Calendar from './Calendar/Calendar';
import GraphiQLPage from './GraphiQL/GraphiQLPage';
import InsightsPage from './Insights/InsightsPage';
import OpsPage from './Ops/OpsPage';
import LoginPage from './Login/LoginPage';
import { useTheme } from './theme';

type View = 'calendar' | 'insights' | 'ops' | 'graphiql';

function App() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const [view, setView] = useState<View>('calendar');
  const session = useSession();
  const admin = isAdmin(session);
  // Regular users only have the Calendar.
  const activeView: View = admin ? view : 'calendar';
  const [notice, setNotice] = useState<string | null>(null);
  const signingOut = useRef(false);
  const hadSession = useRef(session !== null);

  // A session that disappears without the user signing out was rejected by the API.
  useEffect(() => {
    if (session) {
      setNotice(null);
    } else if (hadSession.current && !signingOut.current) {
      setNotice('Your session has expired. Please sign in again.');
    }
    hadSession.current = session !== null;
    signingOut.current = false;
  }, [session]);

  const handleSignOut = () => {
    signingOut.current = true;
    setView('calendar');
    clearSession();
  };

  return (
    <div className="App">
      <header className="App-header">
        <h1>MeetingLoop</h1>
        <p>Team meeting calendar</p>
        {session && (
          <nav className="app-tabs" aria-label="Views">
            <button
              type="button"
              className={activeView === 'calendar' ? 'active' : ''}
              aria-current={activeView === 'calendar' ? 'page' : undefined}
              onClick={() => setView('calendar')}
            >
              Calendar
            </button>
            {admin && (
              <>
                <button
                  type="button"
                  className={view === 'insights' ? 'active' : ''}
                  aria-current={view === 'insights' ? 'page' : undefined}
                  onClick={() => setView('insights')}
                >
                  Insights
                </button>
                <button
                  type="button"
                  className={view === 'ops' ? 'active' : ''}
                  aria-current={view === 'ops' ? 'page' : undefined}
                  onClick={() => setView('ops')}
                >
                  Ops
                </button>
                <button
                  type="button"
                  className={view === 'graphiql' ? 'active' : ''}
                  aria-current={view === 'graphiql' ? 'page' : undefined}
                  onClick={() => setView('graphiql')}
                >
                  GraphiQL
                </button>
              </>
            )}
          </nav>
        )}
        <button
          type="button"
          className="theme-toggle"
          onClick={toggleTheme}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {isDark ? <SunIcon /> : <MoonIcon />}
          {isDark ? 'Light mode' : 'Dark mode'}
        </button>
        {session && (
          <>
            <span className="session-user" title={`Signed in as ${session.user.email}`}>
              {session.user.email}
            </span>
            <button type="button" className="theme-toggle" onClick={handleSignOut}>
              Sign out
            </button>
          </>
        )}
      </header>
      <main>
        {!session ? (
          <LoginPage notice={notice} />
        ) : activeView === 'calendar' ? (
          <Calendar />
        ) : activeView === 'insights' ? (
          <InsightsPage />
        ) : activeView === 'ops' ? (
          <OpsPage />
        ) : (
          <GraphiQLPage />
        )}
      </main>
    </div>
  );
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

export default App;
