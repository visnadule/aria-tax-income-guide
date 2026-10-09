const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('src/App.tsx');
const embed = read('src/CompareEmbed.tsx');
const locales = ['en', 'ru'].map(lang => JSON.parse(read(`src/i18n/locales/${lang}.json`)));

// Execute the calculation declarations from the actual components, not copies.
function declarations(source, component, start, end) {
  const componentStart = source.indexOf(`function ${component}(`);
  const startIndex = source.indexOf(start, componentStart);
  const endIndex = source.indexOf(end, startIndex);
  assert.ok(componentStart >= 0 && startIndex >= 0 && endIndex > startIndex);
  return source.slice(startIndex, endIndex);
}

const raiseDeclarations = declarations(app, 'RaiseVisualizer', 'const taxBrackets', 'const current =');
const raiseJS = ts.transpileModule(raiseDeclarations, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const raise = status => new Function(
  'filingStatus',
  `${raiseJS}\nreturn { calculateTax, taxBrackets, standardDeductions };`,
)(status);

test('2025 deductions, bracket boundaries and rates remain unchanged', () => {
  const { taxBrackets, standardDeductions } = raise('single');
  assert.deepEqual(standardDeductions, { single: 15750, mfj: 31500, mfs: 15750, hoh: 23625 });
  const limits = {
    single: [11925, 48475, 103350, 197300, 250525, 626350, Infinity],
    mfj: [23850, 96950, 206700, 394600, 501050, 751600, Infinity],
    mfs: [11925, 48475, 103350, 197300, 250525, 375800, Infinity],
    hoh: [17000, 64850, 103350, 197300, 250525, 626350, Infinity],
  };
  for (const status of Object.keys(limits)) {
    assert.deepEqual(taxBrackets[status].map(b => b.limit), limits[status]);
    assert.deepEqual(taxBrackets[status].map(b => b.threshold), [0, ...limits[status].slice(0, -1)]);
    assert.deepEqual(taxBrackets[status].map(b => b.rate), [.1, .12, .22, .24, .32, .35, .37]);
  }
  for (const locale of locales) {
    assert.match(locale.pathB.flow.forms.necDesc, /600/);
    assert.match(locale.raiseCalc.whyDiffBody, /48[ ,]475/);
  }
});

test('zero taxable income shows 10% for every filing status', () => {
  for (const status of ['single', 'mfj', 'mfs', 'hoh']) {
    const { calculateTax, standardDeductions } = raise(status);
    for (const gross of [0, 1000, standardDeductions[status]]) {
      const result = calculateTax(gross);
      assert.equal(result.taxableIncome, 0);
      assert.equal(result.tax, 0);
      assert.equal(result.marginalRate, .1);
      assert.equal(result.effectiveRate, 0);
    }
  }
});

test('income tax and effective rate exclude Additional Medicare at high wages', () => {
  for (const status of ['single', 'mfj', 'mfs', 'hoh']) {
    const { calculateTax, taxBrackets, standardDeductions } = raise(status);
    for (const gross of [73000, 200000, 250000, 300000, 600000, 1000000]) {
      const taxable = Math.max(0, gross - standardDeductions[status]);
      const expected = taxBrackets[status].reduce(
        (sum, b) => sum + Math.max(0, Math.min(taxable, b.limit) - b.threshold) * b.rate,
        0,
      );
      const result = calculateTax(gross);
      assert.equal(result.tax, expected);
      assert.equal(result.effectiveRate, expected / gross * 100);
    }
  }
  assert.equal(raise('single').calculateTax(73000).tax, 7509);
  assert.doesNotMatch(raiseDeclarations, /additionalMedicare/);
});

test('both comparison components retain all manual numbers and take-home totals', () => {
  for (const [source, component] of [[app, 'ComparisonView'], [embed, 'CompareEmbed']]) {
    const code = declarations(source, component, 'const employed =', '\n  return (');
    const js = ts.transpileModule(code, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const data = new Function(`${js}\nreturn [employed, contracted, soloOwner];`)();
    assert.deepEqual(data.map(d => d.gross), [100000, 100000, 100000]);
    assert.deepEqual(data.map(d => d.federalIncomeTax), [15000, 12500, 9500]);
    assert.deepEqual(data.map(d => d.stateIncomeTax), [4000, 3500, 2600]);
    assert.equal(data[0].preTaxBenefits, 5000);
    assert.equal(data[0].socialSecurityYourHalf, 6200);
    assert.equal(data[0].medicareYourHalf, 1450);
    assert.deepEqual(data.slice(1).map(d => d.businessExpenses), [5000, 25000]);
    assert.deepEqual(data.slice(1).map(d => d.seTaxAmount), [13423, 10597]);
    assert.deepEqual(data.map(d => d.takeHome), [68350, 65577, 52303]);
  }
  const widget = read('public/compare-widget.html');
  for (const amount of ['68,350', '65,577', '52,303']) assert.ok(widget.includes(amount));
});

test('form destinations and withholding explanations agree in EN and RU', () => {
  for (const locale of locales) {
    assert.match(locale.anatomy.w2.box2.where, /25a/);
    for (const form of ['1099nec', '1099k', '1099int', '1099div', '1099r']) {
      assert.match(locale.anatomy[form].box4.where, /25b/);
      assert.doesNotMatch(locale.anatomy[form].box4.where, /25a/);
    }
    assert.match(locale.family1099.forms.nec.landingSpot, /Schedule 1.*3.*1040.*8/);
    assert.match(locale.anatomy['1099div'].box2a.where, /1040.*7.*Schedule D/);
    assert.match(locale.anatomy.scheduleSE.rate.where, /Schedule SE.*12.*Schedule 2.*4/);
    assert.match(locale.anatomy.scheduleSE.deductible.where, /Schedule SE.*13.*Schedule 1.*15/);
    assert.match(locale.anatomy['1099r'].box4.desc, /20%/);
    assert.match(locale.anatomy['1099r'].box4.desc, /10%/);
    assert.doesNotMatch(locale.anatomy['1099r'].box4.desc, /both are adjustable|оба варианта регулируемые/);
  }
});

test('2025 deadlines are translated and include the weekend/holiday rule', () => {
  const expected = [
    ['Apr 15, 2025', 'Jun 16, 2025', 'Sep 15, 2025', 'Jan 15, 2026'],
    ['15 апреля 2025', '16 июня 2025', '15 сентября 2025', '15 января 2026'],
  ];
  for (const [index, locale] of locales.entries()) {
    assert.deepEqual(Object.values(locale.quarterly.deadlines), expected[index]);
    assert.match(locale.quarterly.deadlineWeekendNote, /weekend|выходной/);
    assert.match(locale.anatomy['1099k'].box4.desc, /2025/);
    assert.match(locale.anatomy['1099k'].box4.desc, /2026/);
    assert.match(locale.anatomy['1099k'].box4.desc, /weekend|выходной/);
  }
});

test('no punctuation dashes remain in locale strings or rendered JSX text', () => {
  for (const file of ['src/i18n/locales/en.json', 'src/i18n/locales/ru.json', 'src/i18n/glossary/ru.json']) {
    assert.doesNotMatch(read(file), /[—–]/);
  }
  for (const [name, source] of [
    ['App.tsx', app],
    ['CompareEmbed.tsx', embed],
    ['GlossaryTerm.tsx', read('src/components/GlossaryTerm.tsx')],
  ]) {
    const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    function visit(node) {
      if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) assert.doesNotMatch(node.text, /[—–]/);
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
});

test('iframe height message contracts and new-tab link attributes stay intact', () => {
  assert.match(embed, /postMessage\(\{ iframeHeight: height \}, '\*'\)/);
  const widget = read('public/compare-widget.html');
  assert.match(widget, /type: 'aria-embed-height', height: document.documentElement.scrollHeight/);
  for (const source of [embed, widget]) {
    assert.equal((source.match(/rel="noopener noreferrer"/g) || []).length >= 2, true);
    assert.ok(source.includes('(opens in a new tab)'));
    assert.equal((source.match(/<main\b/g) || []).length, 1);
  }
});
