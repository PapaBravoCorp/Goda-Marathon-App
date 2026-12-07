/**
 * A random id kept in this browser, so one person's attempts and errors read
 * together in Admin -> Activity and Admin -> Health. It identifies a browser,
 * not a person, and is never sent anywhere else.
 */

const CLIENT_KEY = 'goda-client-id';

const randomId = () => {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID();
  } catch { /* fall through */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const browserClientId = () => {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(CLIENT_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
};
