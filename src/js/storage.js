const KEYS = {
  profile: 'weather-profile-v1',
  segments: 'weather-segments-v1',
  itineraries: 'weather-itineraries-v1',
  feedback: 'weather-feedback-v1'
};

export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(KEYS[key])) ?? fallback; }
  catch { return fallback; }
}
export function write(key, value) {
  localStorage.setItem(KEYS[key], JSON.stringify(value));
}
export function remove(key) { localStorage.removeItem(KEYS[key]); }
