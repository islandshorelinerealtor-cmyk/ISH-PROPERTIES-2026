require('dotenv').config();
const db = require('../server/db');
const { readAuthConfig } = require('../server/auth-config');
const { issueRecoveryLink } = require('../server/admin-recovery');

function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  const config = readAuthConfig();
  const recovery = issueRecoveryLink(db, {
    email,
    adminEmails: config.adminEmails,
    baseUrl: config.baseUrl
  });
  console.log(`One-time admin sign-in link (valid for 10 minutes):\n${recovery.link}\nOpen it once in a trusted browser. Do not save or share it.`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
