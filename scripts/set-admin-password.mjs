// Sets the /admin password: stores only its scrypt hash, in .env.local.
// Run from the project folder: node scripts/set-admin-password.mjs
import { randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const ask = (label) =>
  new Promise((resolve) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      console.error('Запустите команду в обычном терминале.');
      process.exit(1);
    }
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') process.exit(1);
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });

const password = await ask('Новый пароль (не короче 12 символов, на экране не виден): ');
if (password.length < 12 || password.length > 200) {
  console.error('Пароль должен быть от 12 до 200 символов. Ничего не изменено.');
  process.exit(1);
}
if ((await ask('Ещё раз: ')) !== password) {
  console.error('Пароли не совпали. Ничего не изменено.');
  process.exit(1);
}

const salt = randomBytes(16);
const line = `ADMIN_PASSWORD_HASH=${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
const file = '.env.local';
const kept = (existsSync(file) ? readFileSync(file, 'utf8') : '')
  .split('\n')
  .filter((l) => !l.startsWith('ADMIN_PASSWORD_HASH='))
  .join('\n')
  .trimEnd();
writeFileSync(file, `${kept ? `${kept}\n` : ''}${line}\n`, { mode: 0o600 });
chmodSync(file, 0o600);
console.log('Готово. Перезапустите сайт, чтобы пароль заработал.');
