export function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function retryAsync(fn, retries = 3, delayMs = 100, wait = sleep) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === retries) {
        break;
      }
      await wait(delayMs * (2 ** attempt));
    }
  }
  throw lastError;
}

export default retryAsync;
