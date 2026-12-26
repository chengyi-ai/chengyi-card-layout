import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const [core, storage, exporter] = await Promise.all(['card-core.js', 'draft-storage.js', 'card-exporter.js'].map(read));

const DraftImageStash = vm.runInNewContext(`${core}\nDraftImageStash;`, { window: {} });
const payload = `${'Ab9+/'.repeat(400)}==`;
const img = `<img src="data:image/jpeg;base64,${payload}" style="width:50%">`;

test('图片正文换成短占位符后可原样还原', () => {
  const stash = new DraftImageStash();
  const html = `前<br>${img}中 $1 $&${img}后`;
  const stashed = stash.stashHTML(html);
  assert.ok(stashed.length < 400);
  assert.equal(stashed.length + stash.savedLength, html.length, '体积上限必须仍按原始长度计算');
  assert.equal(stash.restore(stashed), html);

  const src = `data:image/png;base64,${payload}`;
  const single = new DraftImageStash();
  assert.ok(single.stashSrc(src).startsWith('data:image/png;base64,'));
  assert.equal(single.restore(single.stashSrc(src)), src);
});

test('接近草稿上限的单张大图不会耗尽正则栈', () => {
  const src = `data:image/png;base64,${'A'.repeat(11_900_000)}`;
  const html = `<img src="${src}">`;
  const stash = new DraftImageStash();
  assert.equal(stash.restore(stash.stashHTML(html)), html);
  assert.equal(stash.restore(stash.stashSrc(src)), src);
});

test('正文夹带标签、引号或实体时不替换，交给清洗规则处理', () => {
  for (const tail of ['<script>alert(1)</script>', '&quot; onerror=&quot;alert(1)', "' onerror='alert(1)"]) {
    const html = `<img src="data:image/png;base64,${payload}${tail}">`;
    assert.equal(new DraftImageStash().stashHTML(html), html);
    const src = `data:image/png;base64,${payload}${tail}`;
    assert.equal(new DraftImageStash().stashSrc(src), src);
  }
  const svg = `<img src="data:image/svg+xml;base64,${payload}">`;
  assert.equal(new DraftImageStash().stashHTML(svg), svg);
});

test('保存快照与后续编辑互不影响', () => {
  const context = {};
  vm.runInNewContext(storage, context);
  const store = { drafts: [{ id: 'a', data: { content: 'x' } }], deletedDrafts: { b: 1 }, skipped: undefined };
  const copy = context.CardDraftStorage.cloneStore(store);
  store.drafts[0].data.content = 'y';
  store.drafts.push({ id: 'c' });
  store.deletedDrafts.c = 2;
  assert.equal(JSON.stringify(copy), '{"drafts":[{"id":"a","data":{"content":"x"}}],"deletedDrafts":{"b":1}}');
});

test('旧分区迁移确认一次后，保存不再重读整个数据库', () => {
  assert.match(storage, /if \(this\._legacyMigrated\) return;/);
  assert.match(storage, /throw migrationError \|\| error; \}\s*this\._legacyMigrated = true;/, '只有迁移事务成功后才能跳过');
});

test('导出时 html2canvas 不再克隆编辑器和其他预览页', () => {
  assert.match(exporter, /ignoreElements: \(element\) => document\.body\.contains\(element\)\s*&& !element\.contains\(card\) && !card\.contains\(element\)/);
});
