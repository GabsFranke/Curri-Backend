const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const INSTANCE = 'curri-vertex:us-central1:curri-db';
const PROXY_PORT = 5433;

// Read DATABASE_URL from Secret Manager
console.log('Reading DATABASE_URL from Secret Manager...');
const secretUrl = execSync(
  'gcloud secrets versions access latest --secret=curri-backend-database-url',
  { encoding: 'utf8' }
).trim();

// Parse components: postgresql://USER:PASSWORD@HOST/DB?params
const url = new URL(secretUrl);
const user = decodeURIComponent(url.username);
const password = decodeURIComponent(url.password);
const dbName = url.pathname.replace('/', '');

if (!user || !password) {
  console.error('Could not parse credentials from DATABASE_URL');
  process.exit(1);
}

console.log(`User: ${user}, Database: ${dbName}`);

// Start Cloud SQL Auth Proxy
const proxyPath = path.join(os.tmpdir(), process.platform === 'win32' ? 'cloud-sql-proxy.exe' : 'cloud-sql-proxy');

if (!fs.existsSync(proxyPath)) {
  console.log('Downloading cloud-sql-proxy...');
  const ext = process.platform === 'win32' ? 'windows.amd64.exe' : 'linux.amd64';
  execSync(
    `curl -fsSL -o "${proxyPath}" "https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.15.0/cloud-sql-proxy.${ext}"`,
    { stdio: 'inherit' }
  );
  if (process.platform !== 'win32') fs.chmodSync(proxyPath, 0o755);
}

console.log(`Starting proxy on port ${PROXY_PORT}...`);
const proxy = spawn(proxyPath, ['--port', String(PROXY_PORT), INSTANCE]);

let migrationsDone = false;

proxy.stderr.on('data', (data) => {
  const msg = data.toString();
  process.stderr.write(data);
  if (msg.includes('Ready') && !migrationsDone) {
    migrationsDone = true;
    console.log('Proxy ready. Running migrations...\n');
    try {
      const dbUrl = `postgresql://${user}:${password}@localhost:${PROXY_PORT}/${dbName}`;
      execSync(`npx prisma migrate deploy`, {
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: dbUrl },
      });
      console.log('\nMigrations complete.');
      proxy.kill();
      process.exit(0);
    } catch (e) {
      console.error('\nMigration failed:', e.message);
      proxy.kill();
      process.exit(1);
    }
  }
});

proxy.stdout.on('data', (data) => process.stdout.write(data));
proxy.on('exit', (code) => {
  if (!migrationsDone) {
    console.error(`Proxy exited with code ${code}`);
    process.exit(1);
  }
});

setTimeout(() => {
  console.error('Timed out waiting for proxy.');
  proxy.kill();
  process.exit(1);
}, 120000);
