import fs from 'node:fs';
import { demo } from './demo.mjs';

const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const output = new URL('generated/', import.meta.url);
fs.mkdirSync(output, { recursive: true });
const write = (name, html) => fs.writeFileSync(new URL(name + '.html', output), html);
const notebook = read('shell.html')
  .replace('/*STYLE*/', () => read('style.css'))
  .replace('/*CLIENT*/', () => read('client.js'));
for (const [name, mode] of [['index', 'home'], ['demo', 'demo'], ['journal', 'private']]) {
  write(name, notebook
    .replace('NOTEBOOK_MODE', mode)
    .replace('<!--DEMO_DATA-->', mode === 'demo'
      ? '<script type="application/json" id="demo-data">' + JSON.stringify(demo).replaceAll('<', '\\u003c') + '</script>'
      : ''));
}
const auth = read('auth-page.html');
const forms = {
  login: {
    title: 'Sign in', description: 'Open your private notebook.', button: 'Sign in',
    links: '<a href="/recover">Forgot password?</a><a href="/signup">Create my journal</a>',
    password: 'current-password',
  },
  signup: {
    title: 'Create my journal', description: 'Choose a username and password for your private notebook.',
    button: 'Create my journal', links: '<a href="/login">Already have a journal? Sign in</a>',
    password: 'new-password',
  },
  recover: {
    title: 'Reset your password', description: 'Enter your username and the recovery code you saved.',
    button: 'Reset password', links: '<a href="/login">Back to sign in</a>',
    password: 'new-password',
  },
};
for (const [name, form] of Object.entries(forms)) {
  write(name, auth
    .replaceAll('AUTH_ROUTE', name)
    .replaceAll('AUTH_TITLE', form.title)
    .replace('AUTH_DESCRIPTION', form.description)
    .replace('AUTH_BUTTON', form.button)
    .replace('AUTH_LINKS', form.links)
    .replace('AUTH_RECOVERY', name === 'recover'
      ? '<label>Recovery code<input required name="recoveryCode" type="password" maxlength="72" spellcheck="false" autocomplete="off"></label>'
      : '')
    .replace('AUTH_PASSWORD_LABEL', name === 'recover' ? 'New password' : 'Password')
    .replace('AUTH_PASSWORD', form.password)
    .replace('AUTH_RULES', name === 'login' ? '' : 'minlength="15" aria-describedby="password-hint"')
    .replace('AUTH_HINT', name === 'login' ? '' : '<small id="password-hint">Use at least 15 characters.</small>'));
}
