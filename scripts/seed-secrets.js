const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PREFIX = process.argv[2] || 'curri-backend';
const ENV_FILE = process.argv[3] || '.env.prod';

const envPath = path.resolve(ENV_FILE);
if (!fs.existsSync(envPath)) {
  console.error(`File not found: ${envPath}`);
  process.exit(1);
}

function toSecretName(prefix, envKey) {
  return `${prefix}-${envKey.toLowerCase().replace(/_/g, '-')}`;
}

function run(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: 'pipe' });
  } catch {
    return null;
  }
}

const content = fs.readFileSync(envPath, 'utf8');
const lines = content.split('\n');
const seeded = [];

for (const rawLine of lines) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#') || line.startsWith('---')) continue;

  const eqIdx = line.indexOf('=');
  if (eqIdx <= 0) continue;

  const key = line.substring(0, eqIdx).trim();
  let value = line.substring(eqIdx + 1).trim();

  // Strip surrounding quotes
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }

  const name = toSecretName(PREFIX, key);
  const tmpFile = path.join(require('os').tmpdir(), `seed-${name}.tmp`);
  fs.writeFileSync(tmpFile, value, 'utf8');

  const exists = run(`gcloud secrets describe "${name}" --format="value(name)"`);
  if (exists && exists.trim()) {
    console.log(`Updating: ${name}  (${key})`);
    run(`gcloud secrets versions add "${name}" --data-file="${tmpFile}" --quiet`);
  } else {
    console.log(`Creating: ${name}  (${key})`);
    run(`gcloud secrets create "${name}" --data-file="${tmpFile}" --labels="env=prod,app=${PREFIX}" --quiet`);
  }

  fs.unlinkSync(tmpFile);
  seeded.push({ key, name });
}

console.log(`\nSeeded ${seeded.length} secrets for ${PREFIX}:`);
for (const { key, name } of seeded) {
  console.log(`  ${key}=${name}:latest`);
}
