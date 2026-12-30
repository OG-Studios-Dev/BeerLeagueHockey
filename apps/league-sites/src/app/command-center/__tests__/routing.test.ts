import { createServerClient } from '@supabase/ssr';
import { NextRequest } from 'next/server';
import { middleware } from '../../../middleware';

jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));

const createClient = jest.mocked(createServerClient);
const getUser = jest.fn();
const productionHost = 'hockey-life.beerleaguehockey.ca';
const originalStage = process.env.VERCEL_ENV;

function request(path: string, { host = productionHost, method = 'GET', headers = {} } = {}) {
  return new NextRequest(`https://${host}${path}`, {
    method,
    headers: { host, ...headers },
  });
}

function rewrite(response: Response) {
  const target = response.headers.get('x-middleware-rewrite');
  return target ? new URL(target) : null;
}

beforeEach(() => {
  process.env.VERCEL_ENV = 'production';
  createClient.mockReset().mockReturnValue({ auth: { getUser } } as never);
  getUser.mockReset().mockResolvedValue({});
});

afterEach(() => {
  if (originalStage === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = originalStage;
});

it.each([
  ['GET', '/'],
  ['GET', '/hockey-life'],
  ['GET', '/hockey-life/'],
  ['HEAD', '/hockey-life'],
  ['HEAD', '/hockey-life/'],
  ['HEAD', '/'],
])('rewrites %s %s on the Hockey Life host and retains the query', async (method, path) => {
  const query = '?season=145ac7ee-99fb-4a50-a0b5-37f24e9991f3&utm_source=league';
  const response = await middleware(request(path + query, { method }));
  expect(rewrite(response)?.pathname).toBe('/command-center');
  expect(rewrite(response)?.search).toBe(query);
  expect(response.headers.get('x-middleware-request-x-hockey-life-command-center')).toBe('1');
  expect(getUser).toHaveBeenCalledTimes(1);
});

it.each([
  '/?classic=1',
  '/?classic=0&classic=1',
  '/?division=elite',
  '/?division=',
  '/?preview=true',
  '/?editor=1',
  '/?embed=1',
  '/?code=example',
  '/?error_description=example',
  '/schedule',
  '/register',
  '/me',
  '/command-center',
  '/command-center/other.woff2',
  '/other.ttf',
])('preserves the classic subdomain route for %s', async (path) => {
  const response = await middleware(request(path));
  expect(rewrite(response)?.pathname).toBe('/hockey-life' + (path === '/' || path.startsWith('/?') ? '' : path.split('?')[0]));
  expect(response.headers.has('x-middleware-request-x-hockey-life-command-center')).toBe(false);
});

it('preserves the slugged classic page and POST entry point', async () => {
  const classic = await middleware(request('/hockey-life/?classic=1'));
  expect(classic.headers.get('x-middleware-next')).toBe('1');
  const post = await middleware(request('/', { method: 'POST' }));
  expect(rewrite(post)?.pathname).toBe('/hockey-life');
  expect(post.headers.get('x-league-slug')).toBe('hockey-life');
});

it.each([
  'metro.beerleaguehockey.ca',
  'hockey-life.sites.beerleaguehockey.ca',
  'hockey-life.localhost:3001',
  productionHost + ':443',
])(
  'retains subdomain routing for %s even with spoofed forwarding headers',
  async (host) => {
    const response = await middleware(request('/', { host, headers: { 'x-forwarded-host': productionHost } }));
    expect(rewrite(response)?.pathname).toBe(host.startsWith('metro') ? '/metro' : '/hockey-life');
    expect(response.headers.has('x-middleware-request-x-hockey-life-command-center')).toBe(false);
  },
);

it.each(['inter.woff2', 'anton.woff2', 'stadium.ttf', 'OFL.txt'])('passes through only the exact licensed font asset path %s', async (asset) => {
  const response = await middleware(request('/command-center/' + asset));
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(rewrite(response)).toBeNull();
  const other = await middleware(request('/command-center/' + asset, { host: 'metro.beerleaguehockey.ca' }));
  expect(rewrite(other)?.pathname).toBe('/metro/command-center/' + asset);
});

it('does not propagate a client-supplied access header', async () => {
  const response = await middleware(request('/command-center', {
    headers: { 'x-hockey-life-command-center': '1' },
  }));
  expect(rewrite(response)?.pathname).toBe('/hockey-life/command-center');
  const forwardedHeaders = response.headers.get('x-middleware-override-headers')?.split(',');
  expect(forwardedHeaders).toContain('host');
  expect(forwardedHeaders).not.toContain('x-hockey-life-command-center');
});

it('carries refreshed session cookies through the rewrite', async () => {
  createClient.mockImplementationOnce((_url, _key, options) => ({
    auth: {
      getUser: async () => {
        if (!('getAll' in options.cookies) || !options.cookies.setAll) {
          throw new Error('Missing Supabase cookie adapter');
        }
        expect(options.cookies.getAll()).toContainEqual({ name: 'session', value: 'old' });
        options.cookies.setAll([{
          name: 'session',
          value: 'new',
          options: { path: '/', httpOnly: true, secure: true, sameSite: 'lax' },
        }]);
      },
    },
  }) as never);
  const response = await middleware(request('/', { headers: { cookie: 'session=old; other=keep' } }));
  expect(rewrite(response)?.pathname).toBe('/command-center');
  expect(response.headers.get('x-middleware-request-cookie')).toContain('session=new');
  expect(response.headers.get('x-middleware-request-cookie')).toContain('other=keep');
  expect(response.cookies.get('session')).toMatchObject({
    value: 'new', path: '/', httpOnly: true, secure: true, sameSite: 'lax',
  });
});

it('keeps the Hockey Life classic homepage on a preview deployment', async () => {
  process.env.VERCEL_ENV = 'preview';
  expect(rewrite(await middleware(request('/')))?.pathname).toBe('/hockey-life');
});

it('preserves classic iframe previews', async () => {
  const response = await middleware(request('/', { headers: { 'sec-fetch-dest': 'iframe' } }));
  expect(rewrite(response)?.pathname).toBe('/hockey-life');
});

it('retains direct preview routing on a bridg3 deployment host', async () => {
  process.env.VERCEL_ENV = 'preview';
  const lookup = jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json([]));
  try {
    const response = await middleware(request('/command-center?season=fall', {
      host: 'league-sites-abc123-bridg3.vercel.app',
    }));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(rewrite(response)).toBeNull();
    expect(getUser).toHaveBeenCalledTimes(1);
  } finally {
    lookup.mockRestore();
  }
});
