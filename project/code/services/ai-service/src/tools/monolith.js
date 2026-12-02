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
  async function call(method, path, token, data) {
    try {
      const response = await http.request({
        method,
        url: `${baseUrl}${path}`,
        data,
        timeout: timeoutMs,
        headers: { authorization: token },
      });
      return response.data?.data;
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
    getMeeting: (meetingId, token) => call('get', `/api/meetings/${meetingId}`, token),
    createActionItem: (meetingId, item, token) =>
      call('post', `/api/meetings/${meetingId}/action-items`, token, item),
  };
}
