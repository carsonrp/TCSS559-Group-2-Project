import * as repository from './calendar.repository.js';
import {
  createGoogleEvent,
  deleteGoogleEvent,
  isGoogleCalendarConfigured,
  updateGoogleEvent,
} from './googleCalendarProvider.js';

async function synchronize(event, operation) {
  if (!isGoogleCalendarConfigured()) {
    const updated = await repository.updateSyncState(event.meeting_id, {
      google_event_id: event.google_event_id,
      sync_status: 'failed',
    });
    console.warn(JSON.stringify({
      level: 'warn',
      event: 'google_calendar.sync_disabled',
      operation,
      meeting_id: event.meeting_id,
      reason: 'missing_configuration',
    }));
    return updated;
  }
  try {
    let remoteEvent;
    if (operation === 'delete') {
      if (event.google_event_id) {
        await deleteGoogleEvent(event.google_event_id);
      }
      const updated = await repository.updateSyncState(event.meeting_id, {
        google_event_id: event.google_event_id,
        sync_status: 'synced',
      });
      console.info(JSON.stringify({
        level: 'info',
        event: 'google_calendar.sync_succeeded',
        operation,
        meeting_id: event.meeting_id,
      }));
      return updated;
    }
    if (operation === 'update' && event.google_event_id) {
      remoteEvent = await updateGoogleEvent(event.google_event_id, event);
    } else {
      remoteEvent = await createGoogleEvent(event);
    }
    const updated = await repository.updateSyncState(event.meeting_id, {
      google_event_id: remoteEvent.id,
      sync_status: 'synced',
    });
    console.info(JSON.stringify({
      level: 'info',
      event: 'google_calendar.sync_succeeded',
      operation,
      meeting_id: event.meeting_id,
    }));
    return updated;
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'google_calendar.sync_failed',
      operation,
      meeting_id: event.meeting_id,
      message: error.message,
    }));
    return repository.updateSyncState(event.meeting_id, {
      google_event_id: event.google_event_id,
      sync_status: 'failed',
    });
  }
}

export function syncCreatedEvent(event) {
  return synchronize(event, 'create');
}

export function syncUpdatedEvent(event) {
  return synchronize(event, 'update');
}

export function syncDeletedEvent(event) {
  return synchronize(event, 'delete');
}

export default { syncCreatedEvent, syncDeletedEvent, syncUpdatedEvent };
