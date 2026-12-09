import { init, nativeNodeFetchIntegration } from '@sentry/nextjs';
import '../../../../sentry.server.config';

jest.mock('@sentry/nextjs', () => ({ init: jest.fn(), nativeNodeFetchIntegration: jest.fn() }));

it('excludes object reads from Sentry spans/breadcrumbs and the diagnostic from transaction reporting', () => {
  const options = (init as jest.Mock).mock.calls[0][0];
  expect(nativeNodeFetchIntegration).toHaveBeenCalledTimes(1);
  const skip = (nativeNodeFetchIntegration as jest.Mock).mock.calls[0][0].ignoreOutgoingRequests;
  const path = '/storage/v1/object/newspaper-media-private/reviewed-art/v1/';
  expect(skip('https://example.invalid' + path + 'synthetic.json')).toBe(true);
  expect(skip('https://example.invalid/unrelated')).toBe(false);
  expect(options.beforeSendTransaction({transaction:'POST /api/hockey-life-times/check-private-art'})).toBeNull();
  expect(options.beforeSendTransaction({transaction:'POST',spans:[{description:'GET '+path+'synthetic.png'}]})).toBeNull();
  const ordinary = {transaction:'GET /unrelated'};expect(options.beforeSendTransaction(ordinary)).toBe(ordinary);
});
