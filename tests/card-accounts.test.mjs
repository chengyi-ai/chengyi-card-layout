import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const [core, accounts] = await Promise.all(['card-core.js', 'card-accounts.js']
  .map((file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));

const KEY = 'article-card-accounts:local';
const PNG = 'data:image/png;base64,AA==';

function setup(initial, { quota = false } = {}) {
  const storage = new Map(initial === undefined ? [] : [[KEY, initial]]);
  const context = {
    window: { addEventListener() {} },
    document: {},
    console: { ...console, error() {} },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { if (quota) throw new Error('quota'); storage.set(key, value); },
    },
  };
  vm.createContext(context);
  vm.runInContext(`${core}\n${accounts}\nglobalThis.Manager = CardAccountManager; globalThis.normalize = normalizeCardAccounts;`, context);
  const manager = Object.create(context.Manager.prototype);
  manager.render = () => {};
  manager.accounts = [];
  return { context, manager, storage };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test('账号规范化：过滤无名和危险头像，去重并保证 ID 唯一', () => {
  const { context } = setup();
  const result = plain(context.normalize([
    { id: 'a', name: ' 甲 ', avatar: PNG },
    { id: 'b', name: '甲', avatar: PNG },
    { id: 'a', name: '乙', avatar: 'javascript:alert(1)' },
    { id: 'c', name: '  ' },
    null,
  ]));
  assert.deepEqual(result.map(({ name, avatar }) => ({ name, avatar })), [
    { name: '甲', avatar: PNG }, { name: '乙', avatar: '' },
  ]);
  assert.notEqual(result[0].id, result[1].id);
});

test('合并备份保留现有账号，重复导入不产生副本', () => {
  const { manager, storage } = setup(JSON.stringify([{ id: 'a', name: '甲', avatar: '' }]));
  const incoming = [{ id: 'a', name: '乙', avatar: PNG }, { id: 'x', name: '甲', avatar: '' }];
  assert.equal(manager.merge(incoming), 1);
  assert.equal(manager.merge(incoming), 0);
  assert.deepEqual(JSON.parse(storage.get(KEY)).map((item) => item.name), ['甲', '乙']);
});

test('数据损坏或空间不足时报错，不覆盖原数据', () => {
  const broken = setup('{oops');
  assert.throws(() => broken.manager.merge([{ name: '乙' }]), /未做任何修改/);
  assert.equal(broken.storage.get(KEY), '{oops');
  const full = setup('[]', { quota: true });
  assert.throws(() => full.manager.merge([{ name: '乙' }]), /账号未保存/);
  assert.deepEqual(plain(full.manager.accounts), []);
});
