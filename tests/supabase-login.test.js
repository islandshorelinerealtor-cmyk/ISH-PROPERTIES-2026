const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'admin', 'supabase-login.js'), 'utf8');

test('sign-in reports a missing Supabase client without throwing during setup or click', async () => {
  const errors = [];
  const diagnostic = {};
  const notice = {
    append(element) {
      Object.assign(diagnostic, element);
    }
  };
  const listeners = {};
  const button = {
    addEventListener(name, callback) {
      listeners[name] = callback;
    }
  };
  const window = { location: { origin: 'https://example.test' } };
  const context = {
    window,
    document: {
      getElementById(id) {
        return id === 'notice' ? notice : button;
      },
      createElement() {
        return {};
      }
    },
    console: {
      error(message) {
        errors.push(message);
      }
    },
    URL
  };

  assert.doesNotThrow(() => vm.runInNewContext(source, context));
  assert.equal(notice.textContent, 'The sign-in service failed to load. Reload the page and try again.');
  assert.equal(diagnostic.textContent, 'E-CLIENT-LOAD');
  assert.match(errors[0], /E-CLIENT-LOAD/);
  await assert.doesNotReject(listeners.click());
  assert.equal(button.disabled, false);
  assert.match(errors[1], /E-CLIENT-LOAD/);
});
