import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const envPath = resolve('.env');

function promptForKey() {
  return new Promise((resolvePromise, reject) => {
    process.stdout.write('Enter your Gemini API key (input hidden): ');

    const input = process.stdin;
    const isTty = Boolean(input.isTTY);
    let value = '';

    if (isTty) {
      input.setRawMode(true);
      input.setEncoding('utf8');
    }
    input.resume();

    const finish = () => {
      if (isTty) {
        input.setRawMode(false);
      }
      input.pause();
      process.stdout.write('\n');
      resolvePromise(value.trim());
    };

    input.on('data', (chunk) => {
      for (const character of chunk.toString()) {
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\u0003') {
          process.stdout.write('\nConfiguration cancelled.\n');
          process.exitCode = 130;
          finish();
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (character === '\u001b') {
          continue;
        }
        value += character;
      }
    });
    input.once('error', reject);
  });
}

async function readExistingEnv() {
  try {
    return await readFile(envPath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return '';
    }
    throw error;
  }
}

function updateKey(content, key) {
  const lines = content.split(/\r?\n/);
  const keyPattern = /^GEMINI_API_KEY\s*=.*$/;
  const existingLine = lines.findIndex((line) => keyPattern.test(line));
  const newLine = `GEMINI_API_KEY=${key}`;

  if (existingLine >= 0) {
    lines[existingLine] = newLine;
  } else {
    lines.push(newLine);
  }

  return `${lines
    .filter((line, index) => line || index < lines.length - 1)
    .join('\n')
    .replace(/\n*$/, '')}\n`;
}

const key = await promptForKey();
if (!key) {
  console.error('No API key was provided.');
  process.exitCode = 1;
} else {
  const existingEnv = await readExistingEnv();
  await writeFile(envPath, updateKey(existingEnv, key), {
    encoding: 'utf8',
    mode: 0o600,
  });
  console.log('Gemini API key saved to .env. Restart the backend to use it.');
}
