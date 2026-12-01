// Payment provider integration (Stripe).
const stripeApiKey = process.env.STRIPE_API_KEY;

// Webhook payloads are verified against this shared secret.
const paymentsWebhookSecret = process.env.PAYMENTS_WEBHOOK_SECRET;

export function isPaymentsConfigured(): boolean {
  return Boolean(stripeApiKey && paymentsWebhookSecret);
}
