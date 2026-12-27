'use strict';

/**
 * Opening lines and a three-touch sequence.
 *
 * Default path: templates driven by the extracted signals. That is the honest
 * description of what this does without a model key, and the UI says so.
 *
 * Upgrade path: set OPENAI_API_KEY or ANTHROPIC_API_KEY and the same signals are
 * handed to a model with a hard instruction not to add any fact that is not in
 * the signal list. If the call fails, the templates run instead and the account
 * is marked as template-written, not silently half-model-written.
 */

const SEGMENT_NOUN = {
  enterprise: 'enterprise revenue teams',
  smb: 'lean revenue teams',
  founder: 'founder-led teams',
};

function pick(signals, id) {
  return signals.find((s) => s.id === id);
}

function buildTouches(account, signals) {
  const conv = pick(signals, 'conv_intel_in_jd');
  const leader = pick(signals, 'hiring_revenue_leader');
  const noun = SEGMENT_NOUN[account.segment] || 'revenue teams';

  const hook = conv
    ? `the "${(conv.data && conv.data.role) || 'job ad'}" you have open`
    : leader
      ? `your ${account.leadershipRoles[0].title} search`
      : `${account.gtmRoles} go-to-market roles you have open`;

  return [
    {
      day: 0,
      channel: 'email or LinkedIn',
      text: templateOpener(account, signals),
    },
    {
      day: 3,
      channel: 'email',
      text: `Following up on ${hook}. I wrote a one-page checklist for ${noun} on what to check before a live-call tool goes out to a whole sales floor: who approves what the assistant can say, what the audit trail has to show, and how notes land in the CRM without anyone re-typing them. Want me to send it?`,
    },
    {
      day: 8,
      channel: 'email',
      text: `Last note from me. If ${account.name} reviews meeting tools this quarter, the question that ends most pilots is who is allowed to approve what the assistant says while the call is live. That is the part we built first. Happy to show it in 15 minutes.`,
    },
  ];
}

function templateOpener(account, signals) {
  const conv = pick(signals, 'conv_intel_in_jd');
  const leader = pick(signals, 'hiring_revenue_leader');
  const funding = pick(signals, 'funding_news');
  const leaderNews = pick(signals, 'leadership_news');

  if (conv) {
    const tool = (conv.data && conv.data.tools && conv.data.tools[0]) || 'Gong';
    const role = (conv.data && conv.data.role) || 'account executive';
    return `Your "${role}" ad asks for ${tool}. ${tool} tells you what happened in the call. Nobody is on the call telling you what to say while it is still happening, which is the part we do.`;
  }
  if (leader) {
    return `You are hiring a ${(leader.data && leader.data.role) || account.leadershipRoles[0].title}. Every new revenue leader I meet spends the first quarter on ramp and forecast, and both get decided inside calls. We sit in those calls with the team and put the answer on screen while the buyer is still talking.`;
  }
  if (funding) {
    return `You raised, and the deals that come with it are bigger: security, procurement and a CISO now sit in the room. Those are the calls where enterprise AI deals stall, and they are the ones we join.`;
  }
  if (leaderNews) {
    return `New revenue leadership usually means a fresh look at the stack. The one piece most stacks are missing is help during the call rather than a report after it, which is the only thing we do.`;
  }
  return `${account.gtmRoles} go-to-market roles open on your board, and none of the descriptions I read mention a tool that helps while the call is happening. There is a version of those jobs where the answer is on screen during the conversation instead of in the notes afterwards.`;
}

async function modelOpener(account, signals, provider, key) {
  const facts = signals
    .filter((s) => s.points > 0)
    .map((s) => `- ${s.reason}`)
    .join('\n');

  const prompt = [
    `You write first-touch sales lines for SpikedAI, which joins live sales calls with permission and surfaces verified company knowledge during the conversation, then syncs notes and tasks to Salesforce and HubSpot.`,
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

async function writeSequence(account) {
  const signals = account.signals;
  const touches = buildTouches(account, signals);
  const mode = openerMode();

  if (mode) {
    try {
      const line = await modelOpener(account, signals, mode.provider, mode.key);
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

module.exports = { writeSequence, templateOpener, buildTouches };
