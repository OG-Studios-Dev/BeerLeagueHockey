export const COMMAND_CENTER_HOST = 'hockey-life.beerleaguehockey.ca';
export const COMMAND_CENTER_PATH = '/command-center';
export const COMMAND_CENTER_HOME_HEADER = 'x-hockey-life-command-center';

export const COMMAND_CENTER_FONTS = new Set([
  '/command-center/anton.woff2',
  '/command-center/inter.woff2',
  '/command-center/stadium.ttf',
  '/command-center/OFL.txt',
]);

export function isCommandCenterHome(pathname: string) {
  return pathname === '/' || pathname === '/hockey-life' || pathname === '/hockey-life/';
}

export function requestsClassicHome(query: URLSearchParams, destination: string | null) {
  return query.getAll('classic').includes('1') ||
    query.has('division') || query.has('preview') || query.has('editor') || query.has('embed') ||
    query.has('code') || query.has('error_description') ||
    destination === 'iframe' || destination === 'frame';
}
