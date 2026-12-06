// Runs the workflow's own Code nodes (read straight from workflow/gmout-b1.json)
// against made-up inputs and checks the results. No n8n, network or API keys needed.
//
//   node tests/run_tests.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const wf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'workflow', 'gmout-b1.json'), 'utf8'));
const codeOf = (name) => {
  const node = wf.nodes.find((n) => n.name === name);
  if (!node) throw new Error(`node not found: ${name}`);
  return new Function('$input', '$', node.parameters.jsCode);
};
const items = (arr) => ({ all: () => arr.map((json) => ({ json })), first: () => ({ json: arr[0] }) });

// Runs one Code node. `upstream` holds the output of other nodes it reads with $('Name').
const run = (name, input, upstream = {}) => codeOf(name)(items(input), (n) => {
  if (!upstream[n]) throw new Error(`${name} read node "${n}", which the test did not provide`);
  return items(upstream[n]);
});

let passed = 0;
const test = (title, fn) => {
  try { fn(); passed++; console.log(`  ok   ${title}`); }
  catch (e) { console.log(`  FAIL ${title}\n       ${e.message}`); process.exitCode = 1; }
};

// ------------------------------------------------------------------ lead generation (Crustdata)
console.log('Lead generation');
const form = {
  'New companies to find': 2,
  'What kind of companies?': 'B2B SaaS',
  'Countries': '',
  'Which companies to process': 'Only companies not checked yet',
};
const existing = [
  { 'Lead ID': 'L1', Name: 'Old Co', Domain: 'https://www.oldco.com/', 'ICP(Fit)': 'YES' },
  { 'Lead ID': 'L2', Name: 'Unchecked Co', Domain: 'unchecked.io', 'ICP(Fit)': '' },
  { 'Lead ID': '', Name: '', Domain: '' },
];

test('search request uses ICP size, default countries and the description', () => {
  const [{ json }] = run('Build Crustdata Search', [{}], { 'On form submission': [form] });
  const c = json.body.filters.conditions;
  assert.deepStrictEqual(c[0], { field: 'headcount.total', type: '=>', value: 5 });
  assert.deepStrictEqual(c[1], { field: 'headcount.total', type: '=<', value: 100 });
  assert.deepStrictEqual(c[2].value, ['India', 'United Arab Emirates', 'United States', 'United Kingdom']);
  assert.strictEqual(json.body.limit, 4);
  assert.deepStrictEqual(json.body.search, { query: 'B2B SaaS', mode: 'hybrid' });
  assert.strictEqual(json.body.sorts, undefined, 'search and sorts cannot be combined');
});

test('without a description it sorts by headcount instead', () => {
  const [{ json }] = run('Build Crustdata Search', [{}], { 'On form submission': [{ ...form, 'What kind of companies?': '' }] });
  assert.strictEqual(json.body.search, undefined);
  assert.ok(json.body.sorts);
});

test('asking for 500 companies is capped at 50 (limit 100)', () => {
  const [{ json }] = run('Build Crustdata Search', [{}], { 'On form submission': [{ ...form, 'New companies to find': 500 }] });
  assert.strictEqual(json.wanted, 50);
  assert.strictEqual(json.body.limit, 100);
});

const crustdata = {
  companies: [
    { crustdata_company_id: 1, basic_info: { name: 'Old', primary_domain: 'oldco.com' } },
    { crustdata_company_id: 2, basic_info: { name: 'No Website' } },
    {
      crustdata_company_id: 3,
      basic_info: { name: 'Acme', primary_domain: 'acme.io', employee_count_range: '11-50' },
      taxonomy: { professional_network_industry: 'Software Development' },
      locations: { headquarters: 'Pune, India', country: 'India' },
      funding: { total_investment_usd: 2500000, last_round_type: 'seed' },
    },
    { crustdata_company_id: 4, basic_info: { name: 'Beta', website: 'https://www.beta.ai/home' } },
    { crustdata_company_id: 5, basic_info: { name: 'Gamma', primary_domain: 'gamma.dev' } },
  ],
};
const leadGenUpstream = {
  'Build Crustdata Search': [{ wanted: 2 }],
  'Read Existing Companies': existing,
};

test('new companies: skips ones already in the sheet and ones without a website, stops at the number asked for', () => {
  const out = run('Prepare New Company Rows', [crustdata], leadGenUpstream).map((i) => i.json);
  assert.deepStrictEqual(out.map((r) => r.Domain), ['acme.io', 'beta.ai']);
  assert.strictEqual(out[0]['Lead ID'], 'CD-3');
  assert.strictEqual(out[0].Funding.includes('$2.5M'), true);
});

test('a failed Crustdata call does not stop the run', () => {
  const out = run('Prepare New Company Rows', [{ error: { message: '401 Unauthorized' } }], leadGenUpstream);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].json._none, true);
  assert.match(out[0].json.reason, /using the sheet as it is/);
});

test('only unchecked companies are processed by default', () => {
  const out = run('Pick Rows To Process', existing, { 'On form submission': [form] });
  assert.deepStrictEqual(out.map((i) => i.json.Name), ['Unchecked Co']);
});

test('"All companies" processes every named row', () => {
  const out = run('Pick Rows To Process', existing, { 'On form submission': [{ ...form, 'Which companies to process': 'All companies in the sheet' }] });
  assert.deepStrictEqual(out.map((i) => i.json.Name), ['Old Co', 'Unchecked Co']);
});

// ------------------------------------------------------------------ demo mode (synthetic people)
console.log('\nDemo mode');
const loopRow = [{ Name: 'Acme Skincare', Domain: 'https://www.acmeskin.in/', Location: 'Mumbai, India' }];
const icpYes = [{ company_name: 'Acme Skincare', domain: 'acmeskin.in', icp_fit: 'YES', lead_id: 'CD-1' }];
const people = run('Synthetic Decision Makers', icpYes, { 'Loop Over Items': loopRow }).map((i) => i.json);

test('makes 6 fictional people across roles, so the filter still has to choose', () => {
  assert.strictEqual(people.length, 6);
  assert.ok(people.some((p) => /CEO/.test(p.headline)));
  assert.ok(people.some((p) => /HR|Engineer/.test(p.headline)));
});

test('every profile link is on example.com and marked synthetic', () => {
  for (const p of people) {
    assert.match(p.linkedinUrl, /^https:\/\/example\.com\/in\/demo-/);
    assert.strictEqual(p.isSynthetic, true);
    assert.match(p.about, /^\[Synthetic demo profile\]/);
  }
});

test('the same company always gets the same people', () => {
  const again = run('Synthetic Decision Makers', icpYes, { 'Loop Over Items': loopRow }).map((i) => i.json);
  assert.deepStrictEqual(again, people);
});

const chosen = [people[0], people[2]].map((p) => ({
  name: p.fullName, headline: p.headline, linkedin_url: p.linkedinUrl, company_name: p.companyName,
}));
const postsUpstream = {
  'Leads Update to the Main Sheet': chosen,
  'Clean Enrichment Data': [{ enriched_industry: 'Cosmetics' }],
  'Fetching Services/Products': [{ products_flat: 'Vitamin C serum, sunscreen' }],
};
const posts = run('Synthetic LinkedIn Posts', [{}], postsUpstream).map((i) => i.json);

test('posts come out in the shape the existing "Normalize LinkedIn Posts" node reads', () => {
  const normalized = run('Normalize LinkedIn Posts', posts).map((i) => i.json);
  assert.strictEqual(normalized.length, chosen.length);
  for (const n of normalized) {
    assert.ok(n.username.startsWith('demo-'));
    if (n.has_posts) assert.ok(n.posts_blob.length > 0);
  }
});

test('posts mention the company context', () => {
  const text = posts.filter((p) => p.text).map((p) => p.text).join(' ');
  assert.match(text, /Acme Skincare|Cosmetics|Vitamin C serum/);
});

test('activity check: recent posts mean active, no posts mean inactive', () => {
  const normalized = run('Normalize LinkedIn Posts', [
    ...posts,
    { message: 'No posts found', profile_input: 'demo-quiet-person' },
  ]).map((i) => i.json);
  const checked = run('Synthetic Activity Check', normalized).map((i) => i.json);
  // same rule as the "Lead Sheet Update" node's linkedin_active column
  const active = (t) => { t = String(t).toLowerCase(); const n = parseInt(t, 10) || 0; return !t || t.includes('yr') || (t.includes('mo') && n > 6) ? 'No' : 'Yes'; };
  const quiet = checked.find((c) => c.username === 'demo-quiet-person');
  assert.strictEqual(active(quiet.data.recent_activity_time), 'No');
  for (const c of checked.filter((x) => x.has_posts)) assert.strictEqual(active(c.data.recent_activity_time), 'Yes');
});

test('no decision maker chosen means no posts, not a crash', () => {
  const out = run('Synthetic LinkedIn Posts', [{}], { ...postsUpstream, 'Leads Update to the Main Sheet': [{ name: 'NONE', linkedin_url: '' }] });
  assert.strictEqual(out.length, 0);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
