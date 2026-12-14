// Terminal chat:  npm run cli   (or: node cli.js --session my-id)
import readline from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { stdin as input, stdout as output } from 'node:process';
import { config } from './src/config.js';
import { BookingAssistant } from './src/assistant.js';

const tty = output.isTTY;
const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s) => c('2', s);
const bold = (s) => c('1', s);

const argIdx = process.argv.indexOf('--session');
const sessionId = argIdx > -1 ? process.argv[argIdx + 1] : `cli-${randomBytes(6).toString('hex')}`;

let assistant;
try {
  assistant = new BookingAssistant({ log: (m) => config.debug && console.log(dim(`  [gemini] ${m}`)) });
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const rl = readline.createInterface({ input, output });

console.log(bold('\n🏨🍽️  Hotel & Restaurant Booking Assistant'));
console.log(dim(`session: ${sessionId}   ·   type "exit" to quit, "reset" to start over\n`));
console.log(`${bold('Front Desk:')} Welcome! I can book you a room or a table at our restaurant. How can I help?`);

while (true) {
  let message;
  try { message = (await rl.question(`\n${bold('You:')} `)).trim(); } catch { break; }
  if (!message) continue;
  if (['exit', 'quit'].includes(message.toLowerCase())) break;
  if (message.toLowerCase() === 'reset') {
    await assistant.reset(sessionId);
    console.log(dim('  (conversation cleared)'));
    continue;
  }
  try {
    const result = await assistant.chat(sessionId, message, {
      onEvent: (e) => {
        if (e.type === 'handoff') console.log(dim(`  ↪ ${e.from} → ${e.to}`));
        if (e.type === 'tool') console.log(dim(`  ⚙ ${e.name}${e.ok ? '' : ' (rule check failed; the agent will adjust)'}`));
        if (e.type === 'tool' && config.debug) console.log(dim(`    args=${JSON.stringify(e.args)} → ${JSON.stringify(e.response).slice(0, 400)}`));
        if (e.type === 'redacted') console.log(dim('  🔒 card number removed before sending to the AI'));
        if (e.type === 'error') console.error(e.error);
      },
    });
    console.log(`\n${bold(`${result.agent}:`)} ${result.reply}`);
  } catch (err) {
    console.error(c('31', `\n  ${err.message}`));
  }
}
rl.close();
console.log(dim(`\nGoodbye! Resume this conversation with: npm run cli -- --session ${sessionId}`));
