import axios from 'axios';
import dotenv from 'dotenv';
import { retryAsync } from './retry.service.js';

dotenv.config();
const REQUEST_TIMEOUT_MS = 5000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_URL = 'https://www.googleapis.com/calendar/v3';
let cachedToken;
let tokenExpiresAt = 0;

export function isGoogleCalendarConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN &&
    process.env.GOOGLE_CALENDAR_ID
  );
}

export function getMissingGoogleCalendarSettings() {
  return [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GOOGLE_CALENDAR_ID',
  ].filter((name) => !process.env[name]);
}

async function getAccessToken() {
  if (!isGoogleCalendarConfigured()) {
    throw new Error('Google Calendar credentials are not configured');
  }
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) {
    return cachedToken;
  }
  const credentials = {
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  };
  if (process.env.GOOGLE_REDIRECT_URI) {
    credentials.redirect_uri = process.env.GOOGLE_REDIRECT_URI;
  }
  const response = await retryAsync(() => axios.post(
    TOKEN_URL,
    new URLSearchParams(credentials),
    { timeout: REQUEST_TIMEOUT_MS }
  ));
  cachedToken = response.data.access_token;
  tokenExpiresAt = Date.now() + Number(response.data.expires_in || 3600) * 1000;
  return cachedToken;
}

async function request(method, url, data) {
  const token = await getAccessToken();
  return retryAsync(async () => {
    const response = await axios({
      method,
      url,
      data,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { authorization: `Bearer ${token}` },
    });
    return response.data;
  });
}

function eventUrl(eventId) {
  return `${API_URL}/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID)}/events/${encodeURIComponent(eventId)}`;
}

function toGoogleEvent(event) {
  return {
    summary: event.title || `Meeting ${event.meeting_id}`,
    description: event.description || undefined,
    start: { dateTime: new Date(event.start_time).toISOString() },
    end: { dateTime: new Date(event.end_time).toISOString() },
  };
}

export async function createGoogleEvent(event) {
  const url = `${API_URL}/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID)}/events`;
  return request('POST', url, toGoogleEvent(event));
}

export async function updateGoogleEvent(eventId, event) {
  return request('PUT', eventUrl(eventId), toGoogleEvent(event));
}

export async function deleteGoogleEvent(eventId) {
  await request('DELETE', eventUrl(eventId));
}

export async function getGoogleEvent(eventId) {
  return request('GET', eventUrl(eventId));
}

export default {
  createGoogleEvent,
  deleteGoogleEvent,
  getMissingGoogleCalendarSettings,
  getGoogleEvent,
  isGoogleCalendarConfigured,
  updateGoogleEvent,
};
