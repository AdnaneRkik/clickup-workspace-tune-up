// The guard as a Cloudflare Worker. Needs two secrets (CLICKUP_TOKEN, WEBHOOK_SECRET) and a D1 database called DB.
import rules from '../rules.json' with { type: 'json' };
import { createClient } from './client.mjs';
import { createGuard, d1Store } from './guard.mjs';

export default {
  fetch(request, env) {
    // ClickUp waits 7 seconds. So do not sit out a long "too many requests", but let ClickUp try again.
    const client = createClient({ token: env.CLICKUP_TOKEN, maxWaitMs: 2000, timeoutMs: 5000 });
    return createGuard({ client, secret: env.WEBHOOK_SECRET, store: d1Store(env.DB), rules })(request);
  }
};
