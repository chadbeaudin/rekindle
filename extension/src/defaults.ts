declare const __DEFAULT_SERVER_URL__: string;

export const DEFAULT_SERVER_URL =
  typeof __DEFAULT_SERVER_URL__ !== 'undefined' && __DEFAULT_SERVER_URL__
    ? __DEFAULT_SERVER_URL__
    : 'http://localhost:3456';
