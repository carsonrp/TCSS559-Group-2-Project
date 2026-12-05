import { act, fireEvent, render, screen } from '@testing-library/react';
import App from './App';
import { clearSession, setSession } from './api/auth';

// FullCalendar v7 ships as ES modules, which CRA's Jest setup doesn't transform,
// so the calendar itself is stubbed out here.
jest.mock('./Calendar/Calendar', () => () => <div data-testid="calendar" />);

afterEach(() => {
  act(() => clearSession());
  localStorage.clear();
});

test('shows the sign-in form when nobody is signed in', () => {
  render(<App />);
  expect(screen.getByText('MeetingLoop')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.queryByTestId('calendar')).not.toBeInTheDocument();
});

test('renders the calendar for a signed-in user and signs out', () => {
  act(() => setSession({ token: 'test.token.value', user: { id: 1, email: 'admin@example.com', role: 'admin' } }));
  render(<App />);
  expect(screen.getByTestId('calendar')).toBeInTheDocument();
  expect(screen.getByText('admin@example.com')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  expect(screen.queryByText(/session has expired/)).not.toBeInTheDocument();
});

test('explains when the API ends the session', () => {
  act(() => setSession({ token: 'test.token.value', user: { id: 1, email: 'admin@example.com', role: 'admin' } }));
  render(<App />);
  act(() => clearSession());
  expect(screen.getByText(/session has expired/)).toBeInTheDocument();
});
