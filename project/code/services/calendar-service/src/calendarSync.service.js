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
    console.warn(`Google Calendar sync is not configured for meeting ${event.meeting_id}`);
    return updated;
  }
  try {
    let remoteEvent;
    if (operation === 'delete') {
      if (event.google_event_id) {
        await deleteGoogleEvent(event.google_event_id);
      }
      return repository.updateSyncState(event.meeting_id, {
        google_event_id: event.google_event_id,
        sync_status: 'synced',
      });
    }
    if (operation === 'update' && event.google_event_id) {
      remoteEvent = await updateGoogleEvent(event.google_event_id, event);
    } else {
      remoteEvent = await createGoogleEvent(event);
    }
    return await repository.updateSyncState(event.meeting_id, {
      google_event_id: remoteEvent.id,
      sync_status: 'synced',
    });
  } catch (error) {
    console.error(`Google Calendar ${operation} failed for meeting ${event.meeting_id}:`, error.message);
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
