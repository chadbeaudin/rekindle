declare const __DEFAULT_SERVER_URL__: string;
declare const __DEFAULT_API_TOKEN__: string;

export const DEFAULT_SERVER_URL =
  typeof __DEFAULT_SERVER_URL__ !== 'undefined' && __DEFAULT_SERVER_URL__
    ? __DEFAULT_SERVER_URL__
    : 'http://localhost:3456';

export const DEFAULT_API_TOKEN =
  typeof __DEFAULT_API_TOKEN__ !== 'undefined' ? __DEFAULT_API_TOKEN__ : '';
