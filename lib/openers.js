'use strict';

/**
 * Opening lines and a three-touch sequence.
 *
 * Default path: templates from the profile, filled with the signals extracted for
 * that account. That is the honest description of what this does without a model
 * key, and every row in the UI says so.
 *
 * Upgrade path: set OPENAI_API_KEY or ANTHROPIC_API_KEY and the same signals are
 * handed to a model with a hard instruction not to add any fact that is not in
 * the signal list. If the call fails, the templates run instead and the account is
 * marked as template-written, not silently half-model-written.
 */

function fill(template, vars) {
  const out = String(template || '').replace(/\{(\w+)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] == null ? '' : vars[key]) : ''
  );
  return out.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

function pick(signals, id) {
  return signals.find((s) => s.id === id);
}

function singular(label) {
  return String(label || '')
    .replace(/ies$/i, 'y')
    .replace(/(ses|xes|ches|shes)$/i, (m) => m.slice(0, -2))
    .replace(/([^s])s$/i, '$1');
}

function varsFor(account, profile) {
  const offer = profile.product.offer || 'a short write-up of how we do it';
  const count = account.demandRoles || 0;
  const label = profile.messaging.demandLabel || 'roles matching this profile';
  const phrase = `${count} ${count === 1 ? singular(label) : label}`;
  return {
    demandPhrase: phrase,
    account: account.name,
    what: profile.product.what || '',
    contrast: profile.product.contrast || profile.product.what || '',
    offer,
    offerSentence: `I put together ${offer}.`,
    noun: profile.messaging.noun || 'the teams you sell to',
    demandCount: count,
    demandLabel: label,
    closer: profile.messaging.closer || 'Happy to show what we do in 15 minutes.',
  };
}

function hookFor(account, signals, profile) {
  const incumbent = pick(signals, 'incumbent_named');
  const leadership = pick(signals, 'leadership_role');
  if (incumbent && incumbent.data) return `the "${incumbent.data.role}" you have open`;
  if (leadership && account.leadershipRoles && account.leadershipRoles[0]) return `your ${account.leadershipRoles[0].title} search`;
  const label = profile.messaging.demandLabel || 'roles';
  return `the ${account.demandRoles || 0} ${label} you have open`;
}

function templateOpener(account, signals, profile) {
  const vars = varsFor(account, profile);
  if (!signals.some((s) => s.points > 0)) return fill(profile.messaging.noSignal, vars);
  const incumbent = pick(signals, 'incumbent_named');
  const leadership = pick(signals, 'leadership_role');
  const funding = pick(signals, 'funding_news');
  const leaderNews = pick(signals, 'leadership_news');

  if (incumbent && incumbent.data) {
    const tool = (incumbent.data.tools && incumbent.data.tools[0]) || 'the tool';
    return `Your "${incumbent.data.role}" ad asks for ${tool}. ${vars.contrast}`.trim();
  }
  if (leadership && account.leadershipRoles && account.leadershipRoles[0]) {
    return fill(`You are hiring a ${account.leadershipRoles[0].title}. ${profile.messaging.leadership}`, vars);
  }
  if (funding) return fill(profile.messaging.funding, vars);
  if (leaderNews) return fill(profile.messaging.leadershipNews, vars);
  return fill(profile.messaging.fallback, vars);
}

function buildTouches(account, signals, profile) {
  const vars = varsFor(account, profile);
  const hook = hookFor(account, signals, profile);
  const withHook = { ...vars, hook };

  // With no positive signal there is nothing honest to follow up on, so the
  // account gets the one line and no sequence rather than three invented touches.
  if (!signals.some((s) => s.points > 0)) {
    return [{ day: 0, channel: 'nothing yet', text: templateOpener(account, signals, profile) }];
  }

  return [
    { day: 0, channel: 'email or LinkedIn', text: templateOpener(account, signals, profile) },
    { day: 3, channel: 'email', text: fill(profile.messaging.touch2, withHook) },
    { day: 8, channel: 'email', text: fill(profile.messaging.touch3, withHook) },
  ];
}

async function modelOpener(account, signals, profile, provider, key) {
  const facts = signals
    .filter((s) => s.points > 0)
    .map((s) => `- ${s.reason}`)
    .join('\n');

  const prompt = [
    `You write first-touch sales lines for a company that sells this: ${profile.product.what}`,
    `The buyer is: ${profile.buyer.summary}.`,
    ``,
    `Account: ${account.name}.`,
    `Verified facts about this account (the only facts you may use):`,
    facts || '- none',
    ``,
    `Write one opening line, at most 40 words, no greeting, no "hope this finds you well", no flattery. It must lean on one of the facts above and could only have been written to this company. Do not invent customers, numbers, funding or names. Return only the line.`,
  ].join('\n');

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`anthropic ${res.status}`);
    const data = await res.json();
    return (data.content || []).map((c) => c.text || '').join('').trim();
  }

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 200,
    }),
  });
  if (!res.ok) throw new Error(`openai ${res.status}`);
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

function openerMode() {
  if (process.env.ANTHROPIC_API_KEY) return { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY };
  if (process.env.OPENAI_API_KEY) return { provider: 'openai', key: process.env.OPENAI_API_KEY };
  return null;
}

async function writeSequence(account, profile) {
  const signals = account.signals;
  const touches = buildTouches(account, signals, profile);
  const mode = openerMode();

  if (mode) {
    try {
      const line = await modelOpener(account, signals, profile, mode.provider, mode.key);
      if (line) {
        touches[0] = { ...touches[0], text: line };
        return { touches, openerMode: `model:${mode.provider}` };
      }
    } catch {
      /* fall through to templates */
    }
    return { touches, openerMode: 'template (model call failed)' };
  }
  return { touches, openerMode: 'template' };
}

module.exports = { writeSequence, templateOpener, buildTouches, fill };
