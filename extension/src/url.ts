const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type ValidatedServerUrl =
  | { ok: true; url: string }
  | { ok: false; error: string };

export function validateServerUrl(raw: string): ValidatedServerUrl {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter your Rekindle Web Address first.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid web address (e.g. https://rekindle.yourdomain.com).' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Web address must start with https://.' };
  }

  if (parsed.protocol === 'http:' && !LOCAL_HTTP_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      error: 'Use https:// for remote servers so your Access Password stays encrypted.',
    };
  }

  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { ok: true, url: normalized };
}
