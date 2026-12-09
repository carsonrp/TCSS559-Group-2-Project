INSERT INTO users (name, email, role, department, team, timezone, working_hours_start, working_hours_end)
VALUES
  ('Alice Martinez', 'alice.martinez@meetingloop.com', 'Product Manager', 'Product', 'Platform', 'America/Los_Angeles', '09:00:00', '17:00:00'),
  ('Daniel Lee', 'daniel.lee@meetingloop.com', 'Senior Engineer', 'Engineering', 'Backend', 'America/New_York', '08:00:00', '16:00:00'),
  ('Priya Nair', 'priya.nair@meetingloop.com', 'Engineering Manager', 'Engineering', 'Platform', 'UTC', '09:00:00', '17:00:00'),
  ('Marcus Green', 'marcus.green@meetingloop.com', 'UX Researcher', 'Design', 'Research', 'America/Chicago', '10:00:00', '18:00:00'),
  ('Sofia Patel', 'sofia.patel@meetingloop.com', 'Operations Lead', 'Operations', 'Program Management', 'UTC', '08:30:00', '16:30:00'),
  ('Chris Thompson', 'chris.thompson@meetingloop.com', 'Data Analyst', 'Analytics', 'Insights', 'America/Los_Angeles', '09:30:00', '17:30:00'),
  ('Nina Gomez', 'nina.gomez@meetingloop.com', 'Frontend Engineer', 'Engineering', 'Web', 'Europe/London', '09:00:00', '17:00:00'),
  ('Omar Hassan', 'omar.hassan@meetingloop.com', 'Security Engineer', 'Engineering', 'Infrastructure', 'UTC', '09:00:00', '17:00:00'),
  ('Rachel Kim', 'rachel.kim@meetingloop.com', 'HR Partner', 'People', 'Talent', 'America/Los_Angeles', '08:00:00', '16:00:00'),
  ('Ethan Walsh', 'ethan.walsh@meetingloop.com', 'Customer Success Manager', 'Customer Success', 'Enterprise', 'America/New_York', '07:30:00', '15:30:00');

INSERT INTO meetings (title, description, start_time, end_time, organizer_id, status, google_event_id, created_at)
VALUES
  ('Sprint Planning', 'Review backlog priorities and release scope for the next sprint cycle.', '2026-11-02T09:00:00Z', '2026-11-02T10:00:00Z', 1, 'scheduled', 'evt_1001', '2026-10-28T08:00:00Z'),
  ('Architecture Sync', 'Align on API contracts and dependency changes for the upcoming release.', '2026-11-02T13:00:00Z', '2026-11-02T14:00:00Z', 2, 'scheduled', 'evt_1002', '2026-10-29T12:00:00Z'),
  ('Leadership Check-in', 'Operational review of staffing, delivery progress, and risk highlights.', '2026-11-03T10:30:00Z', '2026-11-03T11:30:00Z', 3, 'scheduled', 'evt_1003', '2026-10-30T13:15:00Z'),
  ('UX Research Debrief', 'Summarize qualitative findings and prioritize design iterations.', '2026-11-03T15:00:00Z', '2026-11-03T16:00:00Z', 4, 'scheduled', 'evt_1004', '2026-10-31T09:45:00Z'),
  ('Operations Review', 'Review staffing capacity, outstanding blockers, and cross-functional dependencies.', '2026-11-04T09:15:00Z', '2026-11-04T10:15:00Z', 5, 'in_progress', 'evt_1005', '2026-10-27T11:00:00Z'),
  ('Insights Deep Dive', 'Analyze service usage trends and recommend process improvements.', '2026-11-05T11:00:00Z', '2026-11-05T12:00:00Z', 6, 'scheduled', 'evt_1006', '2026-10-25T15:15:00Z'),
  ('Frontend Demo', 'Demonstrate the latest meeting workspace prototype and capture team feedback.', '2026-11-06T14:00:00Z', '2026-11-06T15:00:00Z', 7, 'scheduled', 'evt_1007', '2026-10-24T08:25:00Z'),
  ('Security Review', 'Assess authentication workflow and dependency patch readiness for release.', '2026-11-07T09:00:00Z', '2026-11-07T10:00:00Z', 8, 'scheduled', 'evt_1008', '2026-10-21T16:35:00Z'),
  ('Team Retrospective', 'Reflect on the last sprint and identify opportunities for continuous improvement.', '2026-11-08T16:00:00Z', '2026-11-08T17:00:00Z', 9, 'completed', 'evt_1009', '2026-10-20T10:05:00Z'),
  ('Customer Advisory Session', 'Review key account concerns and next-step commitments.', '2026-11-09T10:00:00Z', '2026-11-09T11:00:00Z', 10, 'scheduled', 'evt_1010', '2026-10-19T12:40:00Z'),
  ('Roadmap Alignment', 'Review milestones, dependencies, and sequencing for the quarter plan.', '2026-11-10T12:30:00Z', '2026-11-10T13:30:00Z', 1, 'scheduled', 'evt_1011', '2026-10-18T17:15:00Z'),
  ('Recruiting Sync', 'Share hiring pipeline updates and hiring plan decisions with leadership.', '2026-11-11T15:30:00Z', '2026-11-11T16:00:00Z', 9, 'scheduled', 'evt_1012', '2026-10-17T14:30:00Z'),
  ('Launch Readiness', 'Confirm launch milestones, go-live risk checks, and support coverage.', '2026-11-12T09:30:00Z', '2026-11-12T10:30:00Z', 5, 'scheduled', 'evt_1013', '2026-10-16T08:05:00Z'),
  ('Partner Update', 'Review partner deliverables and open coordination items from the last week.', '2026-11-13T13:00:00Z', '2026-11-13T14:00:00Z', 6, 'completed', 'evt_1014', '2026-10-15T10:20:00Z'),
  ('Quarterly Budget Review', 'Review budget burn, forecast, and planning assumptions for Q4.', '2026-11-14T11:00:00Z', '2026-11-14T12:00:00Z', 3, 'scheduled', 'evt_1015', '2026-10-14T14:10:00Z');

INSERT INTO meeting_attendees (meeting_id, user_id, required)
VALUES
  (1, 2, true),
  (1, 5, true),
  (1, 8, false),
  (2, 1, true),
  (2, 4, true),
  (2, 9, false),
  (3, 3, true),
  (3, 6, true),
  (3, 10, false),
  (4, 2, true),
  (4, 7, true),
  (4, 9, false),
  (5, 1, true),
  (5, 5, true),
  (5, 10, false),
  (6, 4, true),
  (6, 8, false),
  (7, 3, true),
  (7, 6, true),
  (7, 7, false),
  (8, 1, true),
  (8, 2, true),
  (9, 5, true),
  (9, 8, true),
  (9, 10, false),
  (10, 3, true),
  (10, 6, false),
  (11, 2, true),
  (11, 4, true),
  (11, 9, false),
  (12, 1, true),
  (12, 7, false),
  (13, 5, true),
  (13, 8, true),
  (13, 10, false),
  (14, 3, true),
  (14, 9, false),
  (15, 2, true),
  (15, 6, true),
  (15, 8, false);

INSERT INTO calendar_events (meeting_id, start_time, end_time, status, title, description)
SELECT id, start_time, end_time, status, title, description
FROM meetings
ON CONFLICT (meeting_id) DO NOTHING;
