// Keys match entries.expression_key. The original wording always comes from the notebook.
const groups = [
  ['说明截至何时', {
    'so far': '汇报事情到现在的进展，后续还可能变化。',
    'to date': '盘点截至目前的记录，适合报告或比较历史案例。',
    'at the time of writing': '把陈述限定在写作当时，提醒读者情况可能已变。',
  }],
  ['概括前面的内容', {
    'in short': '放在结论前，提醒读者接下来是简短版本。',
    'sum up': '描述概括这个动作，可以说谁总结了什么。',
  }],
  ['说明两者相符', {
    'in line with': '说明做法符合某个原则、目标或预期。',
    'consistent with': '说明观察结果和已有证据相符，还留有其他解释的余地。',
    'align with': '用动词说明两者契合，也可以描述调整做法以配合目标。',
  }],
  ['转到另一面来谈', {
    'on the other hand': '权衡同一件事时，引出另一个值得考虑的方面。',
    'that said': '先认可前一句，再补一个让结论有所保留的情况。',
    'by contrast': '把两个对象放在一起，指出后一项有何不同。',
  }],
  ['提醒读者留意一点', {
    'worth noting': '顺带指出一个值得记下的细节，语气较轻。',
    'draw attention to': '主动把注意力引向某件事，后面接想突出的对象。',
    'i want to reiterate': '重申前面已经说过、希望对方记住的观点。',
  }],
  ['介绍整体的组成', {
    'be made up of': '先说整体，再用被动形式列出组成它的人或部分。',
    'consists of': '用主动形式直接列举构成要素，适合下定义或说明结构。',
  }],
  ['从头开始做', {
    'from scratch': '强调没有沿用现成的基础，第一次做也可以用。',
    'starting over': '已经做过一轮，现在决定回到起点重新做。',
  }],
  ['谈遇到的难题', {
    'run into': '交代做事途中碰到了什么问题。',
    'grapple with': '强调问题棘手，正在费力理解或处理它。',
  }],
  ['说怎样利用资源', {
    'make use of': '平实地说明某项资源派上了什么用场。',
    'make great use of': '在“用到了”之外，强调这项资源用得很充分。',
    'taking advantage of': '突出抓住有利条件或机会来做某事。',
  }],
  ['说明依赖的程度', {
    'rely on': '用动词交代做成一件事需要依靠谁或什么。',
    'almost entirely dependent on': '量化依赖程度，给其他来源留一点余地。',
    'fully reliant on': '强调完全仰赖对方，一旦失去支持就很难继续。',
  }],
];

export function comparisonsByEntry(rows) {
  const byKey = new Map(rows.map((row) => [row.expression_key, row]));
  const byId = new Map();
  for (const [title, notes] of groups) {
    const members = [];
    for (const [key, distinction] of Object.entries(notes)) {
      const row = byKey.get(key);
      if (row?.original_sentence.trim()) {
        members.push({ id: row.id, expression: row.expression, original_sentence: row.original_sentence, distinction });
      }
    }
    if (members.length < 2) continue;
    for (const { id } of members) {
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ title, members });
    }
  }
  return byId;
}
