import * as Sentry from '@sentry/nextjs';

const diagnostic = '/api/hockey-life-times/check-private-art';
const privateRead = (value: unknown) => typeof value === 'string' &&
  value.includes('/storage/v1/object/newspaper-media-private/reviewed-art/v1/');

Sentry.init({
  // Fetch instrumentation otherwise records digest-named object URLs, even as breadcrumbs.
  integrations: [Sentry.nativeNodeFetchIntegration({ ignoreOutgoingRequests: privateRead })],
  beforeSendTransaction(event) {
    if (event.transaction?.includes(diagnostic) || event.spans?.some(span =>
      privateRead(span.description) || Object.values(span.data ?? {}).some(privateRead))) return null;
    return event;
  },
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,

  initialScope: {
    tags: { app: 'league-builder' },
  },

  // Performance monitoring — 100% for payment flows, 10% for everything else
  tracesSampler: ({ name, attributes }) => {
    const url = name || (attributes?.['http.target'] as string) || '';

    if (url.includes(diagnostic)) return 0;

    // 100% sampling for all Stripe/payment routes
    if (url.includes('/api/stripe/') || url.includes('/api/webhooks/stripe/')) {
      return 1.0;
    }

    // 10% for everything else in production, 100% in dev
    return process.env.NODE_ENV === 'production' ? 0.1 : 1.0;
  },

  enabled: process.env.NODE_ENV === 'production',
});
