// DeepSeek balance field selection adapted from
// dsh-provider-usage@0.3.17, lib/index.js, ADAPTERS.deepseek.
// Copyright (c) 2026 lizhouai; MIT, see LICENSE.dsh-provider-usage.
export const providers = Object.freeze(['codex', 'go', 'deepseek', 'deepseek-account', 'zen']);
const sources = {
  codex: 'dsbot-host-cache', go: 'opencode-go-api',
  deepseek: 'deepseek-balance-api', 'deepseek-account': 'unsupported', zen: 'opencode-zen-api',
};
// No model setting or caller-supplied URL participates in these destinations.
const remote = Object.freeze({
  go: 'https://opencode.ai/console/api/go/status',
  zen: 'https://opencode.ai/console/api/billing/status',
  deepseek: 'https://api.deepseek.com/user/balance',
});
const credentialReasons = new Set(['service-unavailable', 'reference-unconfigured', 'resolve-failed', 'invalid-result']);
const windows = [['fiveHour', '5h'], ['week', 'weekly'], ['month', 'monthly']];
const invalid = Symbol('invalid-response');
const timedOut = Symbol('timeout');
const decimal = /^-?\d+(?:\.\d+)?$/;
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function isoDate(value, allowEpoch = false) {
  const millis = typeof value === 'string' && iso.test(value) ? Date.parse(value)
    : allowEpoch && Number.isSafeInteger(value) && value > 0 ? value : NaN;
  const date = new Date(millis);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function goUnits(value) {
  if (value == null) return null;
  if (typeof value === 'string' && /^\d{1,32}$/.test(value)) return BigInt(value);
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw invalid;
}

function goFields(body) {
  const access = body?.access;
  if (access === null || typeof access !== 'object' || Array.isArray(access)) throw invalid;
  const meterMap = access.meters;
  if (meterMap != null && (typeof meterMap !== 'object' || Array.isArray(meterMap))) throw invalid;
  const date = value => {
    if (value == null) return null;
    const iso = isoDate(value, true);
    if (!iso) throw invalid;
    return iso;
  };
  const startsAt = date(access.startsAt), endsAt = date(access.endsAt);
  if (startsAt && endsAt && Date.parse(endsAt) < Date.parse(startsAt)) throw invalid;
  const reported = windows.map(([name, window]) => {
    const raw = meterMap?.[name];
    if (raw != null && (typeof raw !== 'object' || Array.isArray(raw))) throw invalid;
    const used = goUnits(raw?.usedMicroCents), limit = goUnits(raw?.limitMicroCents);
    const remainingPercent = used === null || limit === null || limit === 0n ? null
      : used >= limit ? 0 : Number((limit - used) * 100n / limit);
    return { window, remainingPercent, resetAt: date(raw?.resetsAt) };
  });
  if (!startsAt && !endsAt && reported.every(row => row.remainingPercent === null && row.resetAt === null)) throw invalid;
  return { windows: reported, access: { startsAt, endsAt } };
}

function balanceFields(body) {
  const rows = body?.balance_infos;
  if (!Array.isArray(rows) || rows.length === 0) throw invalid;
  const currencies = new Set();
  const balances = rows.map(raw => {
    const currency = raw?.currency;
    if (!['CNY', 'USD'].includes(currency) || currencies.has(currency)) throw invalid;
    if (![raw.total_balance, raw.granted_balance, raw.topped_up_balance].every(
      value => typeof value === 'string' && decimal.test(value)
    )) throw invalid;
    currencies.add(currency);
    return { currency, amount: raw.total_balance };
  });
  return { balances };
}

function zenAmount(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'string' || !/^-?\d{1,32}$/.test(raw)) throw invalid;
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).padStart(9, '0');
  const whole = digits.slice(0, -8).replace(/^0+(?=\d)/, '');
  const fraction = digits.slice(-8).replace(/0+$/, '');
  const amount = (negative && (whole !== '0' || fraction) ? '-' : '') + whole
    + (fraction ? '.' + fraction : '');
  return amount;
}

function zenFields(body) {
  const balance = zenAmount(body?.balanceMicroCents);
  const availableBalance = zenAmount(body?.availableMicroCents);
  const creditLimit = zenAmount(body?.creditLimitMicroCents);
  if (balance === null && availableBalance === null && creditLimit === null) throw invalid;
  return { amounts: { currency: 'USD', balance, availableBalance, creditLimit } };
}

function codexFields(snapshot) {
  if (!snapshot) return { status: 'unknown', updatedAt: null, reason: 'host-cache-miss' };
  const updatedAt = isoDate(snapshot.fetchedAt, true);
  if (snapshot.status !== 'ok') return { status: 'unknown', updatedAt, reason: 'host-quota-unavailable' };
  if (!Array.isArray(snapshot.groups) || !updatedAt) throw invalid;
  const normalized = [];
  for (const group of snapshot.groups) {
    if (!Array.isArray(group?.windows)) throw invalid;
    for (const row of group.windows) {
      if (row?.disabled === true) continue;
      const fraction = row?.remainingFraction;
      if (fraction == null) continue;
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1
        || typeof row.window !== 'string' || !/^(?:weekly|monthly|[1-9]\d{0,5}[dhm])$/.test(row.window)) throw invalid;
      const resetAt = row.resetAt == null ? null : isoDate(row.resetAt, true);
      if (resetAt === null && row.resetAt != null) throw invalid;
      normalized.push({ window: row.window, remainingPercent: fraction * 100, resetAt });
    }
  }
  if (!normalized.length) return { status: 'unknown', updatedAt, reason: 'host-quota-unavailable' };
  return { status: snapshot.stale === true ? 'stale' : 'ok', updatedAt, windows: normalized };
}

function freeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
  return Object.freeze(value);
}

async function bounded(ms, run) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort();
        reject(timedOut);
      }, ms); }),
      Promise.resolve().then(() => run(controller.signal)),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// readHostQuota is an injected, already-authorized DS Bot host transport. The
// standalone CLI has no such transport and does not try alternative auth paths.
export function createLedger({
  resolveCredential, fetchImpl = globalThis.fetch, readHostQuota, onResult,
  codexRoute = 'local-codex-cli', timeoutMs = 15000, now = () => new Date(),
} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 90000) throw new RangeError('Invalid ledger timeout');
  if (typeof codexRoute !== 'string' || !/^local-codex-cli(?:[:/-][a-zA-Z0-9_.-]+)?$/.test(codexRoute)) {
    throw new TypeError('Invalid Codex route');
  }
  const query = async provider => {
    if (!providers.includes(provider)) throw new TypeError('Unknown ledger provider');
    const result = { provider, source: sources[provider], updatedAt: null };
    if (provider === 'deepseek-account') {
      // The account service can modify login state; do not route it to a credential or transport.
      Object.assign(result, { status: 'unknown', reason: 'account-unsupported' });
    } else if (provider === 'codex' && typeof readHostQuota !== 'function') {
      Object.assign(result, { status: 'unknown', reason: 'host-reader-unavailable' });
    } else {
      try {
        const fields = await bounded(timeoutMs, async signal => {
          if (provider === 'codex') {
            const payload = await readHostQuota({
              endpoint: 'local-agent-quotas', payload: { cachedOnly: true, routes: [codexRoute] },
            }, { signal });
            if (!payload?.quotas || !Object.hasOwn(payload.quotas, codexRoute)) throw invalid;
            return codexFields(payload.quotas[codexRoute]);
          }
          const unavailable = reason => ({ status: 'unknown', reason });
          if (typeof resolveCredential !== 'function') return unavailable('service-unavailable');
          let resolved;
          try { resolved = await resolveCredential(provider, signal); }
          catch { return unavailable('resolve-failed'); }
          if (signal.aborted) throw timedOut;
          if (credentialReasons.has(resolved?.reason)) return unavailable(resolved.reason);
          const key = typeof resolved?.value === 'string' ? resolved.value.trim() : '';
          if (!/^[!-~]+$/.test(key)) return unavailable('invalid-result');
          const response = await fetchImpl(remote[provider], {
            method: 'GET', redirect: 'error', signal,
            headers: { accept: 'application/json', authorization: 'Bearer ' + key },
          });
          if ((provider === 'go' || provider === 'zen') && response.redirected === true) throw invalid;
          if (!response.ok) {
            // Never inspect or relay provider error bodies: they may contain account data.
            if (response.status === 401 || response.status === 403) {
              return { status: 'unknown', reason: 'permission-denied' };
            }
            return { status: 'error', reason: /^(?:[345]\d\d)$/.test(String(response.status))
              ? 'http-' + response.status : 'request-failed' };
          }
          let body;
          try { body = await response.json(); } catch { throw invalid; }
          return { status: 'ok', updatedAt: now().toISOString(),
            ...(provider === 'go' ? goFields(body) : provider === 'zen' ? zenFields(body) : balanceFields(body)) };
        });
        Object.assign(result, fields);
      } catch (error) {
        Object.assign(result, { status: 'error', reason: error === timedOut ? 'timeout'
          : error === invalid ? 'invalid-response' : 'request-failed' });
      }
    }
    freeze(result);
    if (typeof onResult === 'function') await onResult(result);
    return result;
  };
  return Object.freeze({ query });
}
