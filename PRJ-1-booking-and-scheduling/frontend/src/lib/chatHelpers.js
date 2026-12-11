// Small pure helpers for the chat assistant, kept apart from the screen so they can be tested on their own.

export function failureText(err) {
  if (err?.status === 404) return 'That conversation is no longer on the server. Your next message starts a new one.';
  if (err?.status === 429) return 'You are sending messages very quickly. Please wait a moment.';
  return 'The server did not answer. Check that it is running, then try again.';
}

// Turn the web addresses in a message into links, and keep every other character as plain text (never as markup).
const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)])/g;
export function splitLinks(text) {
  return String(text)
    .split(URL_RE)
    .map((part, i) => (i % 2 === 1 ? { href: part, text: part } : { text: part }))
    .filter((p) => p.text !== '');
}
