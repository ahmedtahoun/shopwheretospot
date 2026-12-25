// Puts every other kit's files in the local test bucket, in one go. Usage: seed.mjs <books folder> <state folder>
import { getPlatformProxy } from 'wrangler';import { existsSync, readFileSync, readdirSync } from 'node:fs';
const [dir, state] = process.argv.slice(2), p = await getPlatformProxy({ persist: { path: state + '/v3' } });
const bucket = p.env.FILES;let n = 0;
for (const slug of readdirSync(dir)) if (existsSync(dir + '/' + slug + '/kit')) for (const f of readdirSync(dir + '/' + slug + '/kit')) { await bucket.put('digital/' + slug + '/' + f, readFileSync(dir + '/' + slug + '/kit/' + f)); n++; }
await p.dispose();console.log('seeded ' + n);process.exit(0);
