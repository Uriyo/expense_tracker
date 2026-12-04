// Applies the files in supabase/migrations to your Supabase project.
// Run with `npm run db:push`, which loads .env first. The database password is
// read from DB_PASSWORD there and handed to the Supabase CLI through the
// environment: it is never printed and never appears in a command line.
//
// If the project has been linked (`supabase link`), the CLI's link is used.
// Otherwise the project is found from VITE_SUPABASE_URL, so .env is all it needs.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';

const password = process.env.DB_PASSWORD ?? process.env.SUPABASE_DB_PASSWORD;
if (!password) {
  console.error('No database password found. Put DB_PASSWORD=<your Supabase database password> in .env.');
  process.exit(1);
}

const extra = process.argv.slice(2);
const TEMP = new URL('../supabase/.temp/', import.meta.url);

function push(args, env) {
  const result = spawnSync('supabase', ['db', 'push', ...args, ...extra], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) {
    console.error('Could not run the Supabase CLI. Install it from https://supabase.com/docs/guides/cli');
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (existsSync(new URL('project-ref', TEMP))) {
  push([], { SUPABASE_DB_PASSWORD: password });
}

// Not linked: work out where the database is from the project address.
let ref;
try {
  ref = new URL(process.env.VITE_SUPABASE_URL ?? '').hostname.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1];
} catch {
  ref = undefined;
}
if (!ref) {
  console.error('Set VITE_SUPABASE_URL in .env (or run `supabase link`) so the project can be found.');
  process.exit(1);
}

// A project's direct address (db.<ref>.supabase.co) is IPv6-only, which many
// home connections cannot reach, so go through the connection pooler in the
// project's region. Asking each region "do you know this project?" takes one
// Postgres startup message and no password.
const REGIONS = [
  'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2',
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'sa-east-1',
  'eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1',
];

function knowsProject(host) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port: 5432 });
    const done = (found) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(found);
    };
    const timer = setTimeout(() => done(false), 8000);
    sock.on('error', () => done(false));
    sock.once('connect', () => {
      const sslRequest = Buffer.alloc(8);
      sslRequest.writeInt32BE(8, 0);
      sslRequest.writeInt32BE(80877103, 4);
      sock.write(sslRequest);
      sock.once('data', (reply) => {
        if (reply[0] !== 0x53) return done(false); // 'S': the server will speak TLS
        const secure = tls.connect({ socket: sock, servername: host, rejectUnauthorized: false }, () => {
          const params = Buffer.from(`user\0postgres.${ref}\0database\0postgres\0\0`);
          const head = Buffer.alloc(8);
          head.writeInt32BE(8 + params.length, 0);
          head.writeInt32BE(196608, 4);
          secure.write(Buffer.concat([head, params]));
        });
        secure.on('error', () => done(false));
        secure.once('data', (answer) => done(answer[0] === 0x52)); // 'R': it asks for the password
      });
    });
  });
}

async function findPooler() {
  const cache = new URL('daybook-pooler-host', TEMP);
  if (existsSync(cache)) {
    const [savedRef, savedHost] = readFileSync(cache, 'utf8').trim().split(' ');
    if (savedRef === ref && savedHost) return savedHost;
  }
  const hosts = REGIONS.flatMap((region) => [`aws-0-${region}.pooler.supabase.com`, `aws-1-${region}.pooler.supabase.com`]);
  const answers = await Promise.all(hosts.map(async (host) => ((await knowsProject(host)) ? host : null)));
  const host = answers.find(Boolean);
  if (host) {
    mkdirSync(TEMP, { recursive: true });
    writeFileSync(cache, `${ref} ${host}\n`);
  }
  return host;
}

const host = await findPooler();
if (!host) {
  console.error(
    'Could not find the database for this project. Check the connection, or run `supabase login` and\n' +
      '`supabase link --project-ref ' + ref + '` and try again.',
  );
  process.exit(1);
}

console.log(`Database: ${host}`);
// The password travels in PGPASSWORD, which the CLI's Postgres driver reads.
push(['--db-url', `postgresql://postgres.${ref}@${host}:5432/postgres`], { PGPASSWORD: password });
