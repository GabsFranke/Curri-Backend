/**
 * Refunds a subscription in Lemon Squeezy one of two ways, after showing what
 * it will do and asking to confirm:
 *
 *   npm run refund -- <email or subscription id> all
 *   npm run refund -- <email or subscription id> last-upgrade
 *   add --env .env.prod for the live store (default: .env, the test store)
 *
 * all: every payment of the subscription not refunded yet, newest first. The
 * plan ends (Lemon Squeezy ends it once the first payment is refunded, the
 * backend once the current period's payment is) and the app takes back every
 * credit those payments added.
 * last-upgrade: only the newest payment, which must be a plan change. The app
 * takes back the credits it added; the plan stays where it is.
 *
 * The script only talks to Lemon Squeezy: the app's webhooks take the credits
 * back, so the backend that receives them must be running.
 */
import { config } from 'dotenv';
import { createInterface } from 'node:readline/promises';
import {
  getSubscription,
  issueSubscriptionInvoiceRefund,
  lemonSqueezySetup,
  listSubscriptionInvoices,
  listSubscriptions,
  type Subscription,
  type SubscriptionInvoice,
} from '@lemonsqueezy/lemonsqueezy.js';

type SubscriptionData = Subscription['data'];
type InvoiceData = SubscriptionInvoice['data'];

const REASONS: Record<string, string> = {
  initial: 'first payment',
  renewal: 'renewal',
  updated: 'plan change',
};

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const left = (invoice: InvoiceData) =>
  invoice.attributes.total - invoice.attributes.refunded_amount;
const refundable = (invoice: InvoiceData) =>
  ['paid', 'partial_refund'].includes(invoice.attributes.status) &&
  left(invoice) > 0;

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

function readArgs() {
  const args = process.argv.slice(2);
  const envAt = args.indexOf('--env');
  const envFile = envAt >= 0 ? args[envAt + 1] : '.env';
  const [who, kind] = args.filter(
    (_, i) => envAt < 0 || (i !== envAt && i !== envAt + 1),
  );
  if (!envFile || !who || (kind !== 'all' && kind !== 'last-upgrade')) {
    stop(
      'Usage: npm run refund -- <email or subscription id> <all|last-upgrade> [--env <file>]',
    );
  }
  return { who, kind, envFile };
}

async function findSubscription(who: string): Promise<SubscriptionData> {
  if (/^\d+$/.test(who)) {
    const found = await getSubscription(who);
    if (found.error) stop(`Subscription ${who}: ${found.error.message}`);
    return found.data.data;
  }

  const found = await listSubscriptions({
    filter: {
      userEmail: who,
      ...(process.env.LEMON_SQUEEZY_STORE_ID
        ? { storeId: process.env.LEMON_SQUEEZY_STORE_ID }
        : {}),
    },
  });
  if (found.error) stop(`Subscriptions of ${who}: ${found.error.message}`);
  const subscriptions = found.data.data;
  if (subscriptions.length === 0) stop(`No subscription for ${who}.`);
  if (subscriptions.length > 1) {
    console.log(`${who} has ${subscriptions.length} subscriptions:`);
    for (const s of subscriptions) {
      const a = s.attributes;
      console.log(
        `  ${s.id}  ${a.variant_name}, ${a.status}, started ${a.created_at.slice(0, 10)}`,
      );
    }
    stop('Run again with the subscription id instead of the email.');
  }
  return subscriptions[0];
}

async function main() {
  const { who, kind, envFile } = readArgs();
  config({ path: envFile, quiet: true });
  const apiKey = process.env.LEMON_SQUEEZY_API_KEY;
  if (!apiKey) stop(`No LEMON_SQUEEZY_API_KEY in ${envFile}.`);
  lemonSqueezySetup({ apiKey });

  const subscription = await findSubscription(who);
  const a = subscription.attributes;
  const listed = await listSubscriptionInvoices({
    filter: { subscriptionId: subscription.id },
    page: { size: 100 },
  });
  if (listed.error) stop(`Payments: ${listed.error.message}`);
  const invoices = [...listed.data.data].sort((x, y) =>
    y.attributes.created_at.localeCompare(x.attributes.created_at),
  );

  let chosen: InvoiceData[];
  if (kind === 'all') {
    chosen = invoices.filter(refundable);
    if (chosen.length === 0) stop('Nothing left to refund.');
  } else {
    const newest = invoices[0];
    if (!newest) stop('The subscription has no payments.');
    // The SDK's type lists only initial and renewal; a plan change's invoice says updated
    const reason: string = newest.attributes.billing_reason;
    if (reason !== 'updated') {
      stop(
        `The newest payment is a ${REASONS[reason] ?? reason}, not a plan change: nothing to do for last-upgrade.`,
      );
    }
    if (!refundable(newest)) stop('The newest payment is already refunded.');
    chosen = [newest];
  }

  // A product with one variant names it "Default"
  const plan =
    a.variant_name === 'Default'
      ? a.product_name
      : `${a.product_name}, ${a.variant_name}`;
  console.log(`Lemon Squeezy ${a.test_mode ? 'TEST' : 'LIVE'} store`);
  console.log(
    `Subscription ${subscription.id}: ${plan}, ${a.status}, ${a.user_email}`,
  );
  console.log('Payments, newest first (UTC):');
  for (const invoice of invoices) {
    const i = invoice.attributes;
    const mark = chosen.includes(invoice)
      ? `  <- refund ${dollars(left(invoice))}`
      : '';
    console.log(
      `  ${i.created_at.slice(0, 16).replace('T', ' ')}  ${(REASONS[i.billing_reason] ?? i.billing_reason).padEnd(13)} ${dollars(i.total).padStart(9)}  ${i.status}${mark}`,
    );
  }
  const total = chosen.reduce((sum, invoice) => sum + left(invoice), 0);
  console.log(`Refund ${dollars(total)} in total.`);
  console.log(
    kind === 'all'
      ? 'The app takes back every credit these payments added, and the plan ends.'
      : `The app takes back the credits this payment added. The plan stays on ${plan}.`,
  );

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Type REFUND to go ahead: ');
  rl.close();
  if (answer.trim() !== 'REFUND') {
    console.log('Nothing refunded.');
    return;
  }

  let refunded = 0;
  for (const invoice of chosen) {
    const amount = left(invoice);
    const result = await issueSubscriptionInvoiceRefund(invoice.id, amount);
    if (result.error) {
      stop(
        `Refunding payment ${invoice.id} failed: ${result.error.message}. Refunded so far: ${dollars(refunded)}.`,
      );
    }
    refunded += amount;
    console.log(`Refunded ${dollars(amount)} (payment ${invoice.id}).`);
  }
  console.log(
    `Done: ${dollars(refunded)} refunded. The app takes the credits back as Lemon Squeezy's webhooks arrive.`,
  );
}

main().catch((error: unknown) =>
  stop(error instanceof Error ? error.message : String(error)),
);
