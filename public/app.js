const log = document.getElementById('log');
const form = document.getElementById('composer');
const input = document.getElementById('input');
const sendButton = document.getElementById('send');
const chips = document.getElementById('chips');
const setup = document.getElementById('setup');
const appointmentList = document.getElementById('appointments');
const noAppointments = document.getElementById('no-appointments');

let sessionId = null;
let busy = false;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const scrollToEnd = () => {
  log.scrollTop = log.scrollHeight;
};

const addBubble = (role, text) => {
  log.append(el('div', `bubble ${role}`, text));
  scrollToEnd();
};

const addNote = (text, isError = false) => {
  log.append(el('div', isError ? 'note error' : 'note', text));
  scrollToEnd();
};

const setBusy = value => {
  busy = value;
  sendButton.disabled = value;
  document.getElementById('typing')?.remove();
  if (value) {
    const typing = el('div', 'bubble assistant typing');
    typing.id = 'typing';
    typing.setAttribute('aria-label', 'Assistant is working');
    typing.append(el('span'), el('span'), el('span'));
    log.append(typing);
    scrollToEnd();
  }
};

const post = async (path, body) => {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong.');
  return data;
};

const loadAppointments = async () => {
  const response = await fetch('/api/appointments');
  const { appointments } = await response.json();
  appointmentList.replaceChildren(
    ...appointments.map(a => {
      const item = el('li', 'appointment');
      item.append(
        el('strong', '', a.when),
        el('span', '', `${a.clinician} · ${a.specialty}`),
        el('span', 'muted', a.where),
      );
      return item;
    }),
  );
  noAppointments.hidden = appointments.length > 0;
};

const showConfirmation = confirmation => {
  const card = el('div', 'card');
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', confirmation.title);
  card.append(el('h3', '', confirmation.title));

  const details = el('dl');
  for (const line of confirmation.lines) {
    details.append(el('dt', '', line.label), el('dd', '', line.value));
  }
  card.append(details);

  const actions = el('div', 'card-actions');
  const decline = el('button', 'secondary', 'Not now');
  const approve = el(
    'button',
    confirmation.action === 'cancel' ? 'danger' : 'primary',
    confirmation.action === 'cancel' ? 'Cancel appointment' : 'Confirm',
  );
  decline.type = 'button';
  approve.type = 'button';
  actions.append(decline, approve);
  card.append(actions);

  const answer = approved => {
    if (busy) return;
    actions.replaceChildren(
      el('span', 'muted', approved ? 'Confirmed' : 'Declined'),
    );
    card.classList.add('settled');
    runTurn(() => post('/api/confirm', { sessionId, approved }));
  };
  decline.addEventListener('click', () => answer(false));
  approve.addEventListener('click', () => answer(true));

  log.append(card);
  scrollToEnd();
  approve.focus();
};

const runTurn = async request => {
  setBusy(true);
  try {
    const turn = await request();
    sessionId = turn.sessionId;
    setBusy(false);
    if (turn.activity.length > 0) addNote(turn.activity.join(' · '));
    turn.replies.forEach(text => addBubble('assistant', text));
    if (turn.confirmation) showConfirmation(turn.confirmation);
  } catch (error) {
    setBusy(false);
    addNote(error.message, true);
  }
  await loadAppointments().catch(() => {});
  input.focus();
};

const send = text => {
  const message = text.trim();
  if (!message || busy) return;
  // Typing while a card is open declines it on the server; reflect that here.
  for (const card of log.querySelectorAll('.card:not(.settled)')) {
    card.classList.add('settled');
    card.querySelector('.card-actions').replaceChildren(el('span', 'muted', 'Declined'));
  }
  chips.hidden = true;
  addBubble('user', message);
  input.value = '';
  input.style.height = 'auto';
  runTurn(() => post('/api/chat', { sessionId, message }));
};

form.addEventListener('submit', event => {
  event.preventDefault();
  send(input.value);
});
input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send(input.value);
  }
});
input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
});
chips.addEventListener('click', event => {
  if (event.target instanceof HTMLButtonElement) send(event.target.textContent);
});

const start = async () => {
  const status = await (await fetch('/api/status')).json();
  document.getElementById('signed-in').textContent = `Signed in as ${status.patient}`;
  if (status.mode === 'demo') {
    setup.hidden = false;
    setup.textContent =
      'Demo mode: no AI is connected, so I only understand fixed requests like “Book a GP this week”, “What appointments do I have?” or “Cancel my appointment”. Add ANTHROPIC_API_KEY to .env and restart for the full assistant.';
  }
  addBubble(
    'assistant',
    `Hi ${status.patient.split(' ')[0]}, I can help you book, move or cancel an appointment. What do you need?`,
  );
  await loadAppointments();
};

start().catch(() => addNote('Could not reach the server.', true));
