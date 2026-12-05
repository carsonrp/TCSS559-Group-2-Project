import { fireEvent, render, screen } from '@testing-library/react';
import DailyChart, { niceTicks } from './DailyChart';

test('niceTicks produces round steps that cover the maximum', () => {
  expect(niceTicks(0)).toEqual([0, 1]);
  expect(niceTicks(19.5)).toEqual([0, 5, 10, 15, 20]);
  expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
});

test('the table view lists every day', () => {
  render(
    <DailyChart
      timeZone="America/Los_Angeles"
      days={[
        { date: '2026-11-02', meetings: 2, meeting_hours: 1.5, person_hours: 6 },
        { date: '2026-11-03', meetings: 0, meeting_hours: 0, person_hours: 0 },
      ]}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show table' }));
  expect(screen.getAllByRole('row')).toHaveLength(3);
  expect(screen.getByText('6')).toBeInTheDocument();
});
