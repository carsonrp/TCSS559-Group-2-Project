import axios from 'axios';

export class UpstreamError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Calls the MeetingLoop monolith with the caller's own JWT, so the monolith
// still decides what this user may read or create.
export function createMonolithClient({ baseUrl, timeoutMs = 5000, http = axios }) {
  async function call(method, path, token, data, params) {
    try {
      const response = await http.request({
        method,
        url: `${baseUrl}${path}`,
        data,
        params,
        timeout: timeoutMs,
        headers: { authorization: token },
      });
      return response.data?.data ?? response.data;
    } catch (error) {
      const status = error.response?.status;
      if (status && status < 500) {
        const body = error.response.data?.error ?? {};
        throw new UpstreamError(status, body.code ?? 'UPSTREAM_ERROR', body.message ?? 'Request rejected', body.details);
      }
      throw new UpstreamError(502, 'MONOLITH_UNAVAILABLE', 'Could not reach the MeetingLoop API');
    }
  }

  return {
    getMeeting: (id, token) => call('get', `/api/meetings/${id}`, token),
    getReadiness: (id, token) => call('get', `/api/meetings/${id}/readiness`, token),
    getDependencies: (id, token) => call('get', `/api/meetings/${id}/dependencies`, token),
    listActionItems: (id, token) => call('get', '/api/action-items', token, undefined, { meeting_id: id }),
    checkSlot: ({ start, end, attendeeIds }, token) =>
      call('get', '/api/meetings/validate', token, undefined, { start, end, attendees: attendeeIds.join(',') }),
    createActionItem: (id, item, token) => call('post', `/api/meetings/${id}/action-items`, token, item),
    listUsers: (token) => call('get', '/api/users', token),
    // A cheap JWT-protected read: proves the caller is signed in before audio
    // is sent to the paid transcription API.
    verifyToken: (token) => call('get', '/api/meetings', token, undefined, { page: 1, limit: 1 }),
  };
}
