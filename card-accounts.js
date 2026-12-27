// ===== 发布账号（头像 + 名称）=====
// 这里的账号只是卡片上的作者身份预设，不涉及登录；草稿仍各自保存一份头像和名称，
// 因此编辑或删除账号不会改动其他草稿。
const CARD_ACCOUNTS_KEY = 'article-card-accounts';
const CARD_ACCOUNT_NAME_MAX = 80;

function normalizeCardAccounts(input) {
  if (!Array.isArray(input)) return [];
  const ids = new Set();
  const identities = new Set();
  const accounts = [];
  for (const item of input) {
    const name = safeDraftText(item?.name, '', CARD_ACCOUNT_NAME_MAX);
    if (!name) continue;
    const avatar = isSafeDraftImageSource(item.avatar) ? String(item.avatar) : '';
    const identity = cardAccountIdentity(name, avatar);
    if (identities.has(identity)) continue;
    let id = safeDraftId(item.id, '');
    if (!id || ids.has(id)) id = newCardAccountId();
    ids.add(id);
    identities.add(identity);
    accounts.push({ id, name, avatar });
  }
  return accounts;
}

function cardAccountIdentity(name, avatar) {
  return JSON.stringify([safeDraftText(name, '', CARD_ACCOUNT_NAME_MAX), avatar || '']);
}

function newCardAccountId() {
  return 'a' + Date.now() + Math.random().toString(36).slice(2, 8);
}

class CardAccountManager {
  constructor(app) {
    this.app = app;
    this.accounts = [];
    this.editingId = null;
    this.dialogAvatar = '';
    this.avatarRequest = 0;
    this.dialog = document.getElementById('accountDialog');
    try { this.accounts = this._read(); } catch (error) { this._reportReadError(error); }
    this.render();
    // 其他标签页增删账号后同步列表。
    window.addEventListener('storage', (event) => {
      if (event.key !== this._key()) return;
      try { this.accounts = this._read(); } catch (error) { this._reportReadError(error); }
      this.render();
    });
  }

  _key() { return cardStorageKey(CARD_ACCOUNTS_KEY, cardAccountId()); }

  // 数据损坏时抛错而不是当作空列表，避免下一次保存覆盖原数据。
  _read() {
    const raw = localStorage.getItem(this._key());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('账号数据格式不正确');
    return normalizeCardAccounts(parsed);
  }

  _reportReadError(error) {
    console.error('账号读取失败', error);
  }

  // 每次都基于最新存储修改，多个标签页不会互相覆盖。
  _update(change) {
    let next;
    try { next = normalizeCardAccounts(change(this._read())); }
    catch { throw new Error('无法读取已保存的账号，未做任何修改'); }
    try { localStorage.setItem(this._key(), JSON.stringify(next)); }
    catch { throw new Error('浏览器存储空间不足或不可用，账号未保存'); }
    this.accounts = next;
    this.render();
  }

  current() {
    return {
      name: safeDraftText(document.getElementById('authorName').value, '', CARD_ACCOUNT_NAME_MAX),
      avatar: this.app.editorManager.avatarDataURL || '',
    };
  }

  active() {
    const { name, avatar } = this.current();
    return this.accounts.find((account) => account.name === name && account.avatar === avatar) || null;
  }

  render() {
    const list = document.getElementById('accountList');
    list.replaceChildren(...this.accounts.map((account) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'account-chip';
      button.dataset.accountId = account.id;
      button.title = `切换到「${account.name}」`;
      const avatar = document.createElement('span');
      avatar.className = 'account-chip-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      if (account.avatar) {
        const img = document.createElement('img');
        img.src = account.avatar;
        img.alt = '';
        avatar.appendChild(img);
      } else {
        avatar.textContent = Array.from(account.name)[0];
      }
      const name = document.createElement('span');
      name.className = 'account-chip-name';
      name.textContent = account.name;
      button.append(avatar, name);
      button.addEventListener('click', () => this.switchTo(account.id));
      return button;
    }));
    document.getElementById('accountHint').hidden = this.accounts.length > 0;
    this.syncActive();
  }

  // 选中状态由当前草稿的头像和名称推导，切换草稿、手动改名后都保持准确。
  syncActive() {
    const active = this.active();
    document.querySelectorAll('#accountList .account-chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', String(chip.dataset.accountId === active?.id));
    });
    document.getElementById('accountEditBtn').hidden = !active;
  }

  _apply(account) {
    document.getElementById('authorName').value = account.name;
    this.app.editorManager.setAvatar(account.avatar);
    // 清掉之前上传的文件名，避免和切换后的头像对不上。
    document.getElementById('avatarInput').value = '';
    this.app.updatePreview();
  }

  switchTo(id) {
    if (!this.app.initialized) return;
    const account = this.accounts.find((item) => item.id === id);
    if (account) this._apply(account);
  }

  openAdd() {
    if (!this.app.initialized) return;
    // 当前头像和名称还没存过时直接带入，方便一键保存；否则从空白开始。
    this._open(null, this.active() ? { name: '', avatar: '' } : this.current());
  }

  openEdit() {
    const account = this.active();
    if (this.app.initialized && account) this._open(account.id, account);
  }

  _open(id, { name, avatar }) {
    this.editingId = id;
    this.avatarRequest += 1;
    document.getElementById('accountDialogTitle').textContent = id ? '编辑账号' : '添加账号';
    document.getElementById('accountDialogName').value = name;
    document.getElementById('accountDialogFile').value = '';
    document.getElementById('accountDeleteBtn').hidden = !id;
    this._setDialogAvatar(avatar);
    this._setError('');
    this.dialog.showModal();
    document.getElementById('accountDialogName').focus();
  }

  _setDialogAvatar(avatar) {
    this.dialogAvatar = avatar;
    const img = document.getElementById('accountDialogImg');
    if (avatar) img.src = avatar;
    else img.removeAttribute('src');
  }

  _setError(message) {
    document.getElementById('accountDialogError').textContent = message;
  }

  async handleAvatarFile(input) {
    const file = input.files[0];
    if (!file) return;
    const request = ++this.avatarRequest;
    const saveButton = document.getElementById('accountSaveBtn');
    saveButton.disabled = true;
    try {
      const avatar = await compressImageFile(file, 256, 0.85);
      // 等待期间弹窗可能已关闭或又选了另一张图。
      if (request !== this.avatarRequest) return;
      if (!isSafeDraftImageSource(avatar)) {
        this._setError('无法使用这张图片，请选择 JPG、PNG、WebP 或 GIF');
        return;
      }
      this._setDialogAvatar(avatar);
      this._setError('');
    } finally {
      saveButton.disabled = false;
    }
  }

  save() {
    const name = safeDraftText(document.getElementById('accountDialogName').value, '', CARD_ACCOUNT_NAME_MAX);
    if (!name) return this._setError('请填写账号名称');
    const account = { id: this.editingId || newCardAccountId(), name, avatar: this.dialogAvatar };
    const identity = cardAccountIdentity(name, account.avatar);
    if (this.accounts.some((item) => item.id !== account.id && cardAccountIdentity(item.name, item.avatar) === identity)) {
      return this._setError('已有头像和名称完全相同的账号');
    }
    try {
      this._update((accounts) => (accounts.some((item) => item.id === account.id)
        ? accounts.map((item) => (item.id === account.id ? account : item))
        : [...accounts, account]));
    } catch (error) {
      return this._setError(error.message);
    }
    this.dialog.close();
    this._apply(account);
  }

  remove() {
    const account = this.accounts.find((item) => item.id === this.editingId);
    if (!account || !confirm(`确定删除账号「${account.name}」吗？已有草稿里的头像和名称不受影响。`)) return;
    try {
      this._update((accounts) => accounts.filter((item) => item.id !== account.id));
    } catch (error) {
      return this._setError(error.message);
    }
    this.dialog.close();
  }

  // 恢复备份时合并账号：头像和名称都相同的不重复添加，返回新增数量。
  merge(incoming) {
    let added = 0;
    this._update((accounts) => {
      const merged = normalizeCardAccounts([...accounts, ...normalizeCardAccounts(incoming)]);
      added = merged.length - accounts.length;
      return merged;
    });
    return added;
  }
}

function addCardAccount() { app.accountManager.openAdd(); }
function editCardAccount() { app.accountManager.openEdit(); }
function saveCardAccount() { app.accountManager.save(); }
function deleteCardAccount() { app.accountManager.remove(); }
function handleAccountAvatar(input) { app.accountManager.handleAvatarFile(input); }
window.getCardAccounts = () => (app ? app.accountManager.accounts : []);
window.mergeCardAccounts = (accounts) => (app ? app.accountManager.merge(accounts) : 0);
