const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const source = readFileSync('src/archive-list.js', 'utf8');

function element(textContent = '') {
  const listeners = {};
  return {
    textContent, children: [], checked: false,
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, fn) { listeners[name] = fn; },
    emit(name, event) { return listeners[name](event); },
    append(...nodes) {
      for (const node of nodes) node.parentElement = this;
      this.children.push(...nodes);
    },
    after(node) {
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this) + 1, 0, node);
    },
    closest() { return this.parentElement; },
    querySelectorAll() {
      return this.children.flatMap(child => [child, ...child.querySelectorAll()]);
    }
  };
}

function setup(withIcon, eligible = true, wrapperTag) {
  const header = element();
  const target = element();
  const icon = element();
  if (withIcon) {
    icon.alt = '傳送至下一關';
    const wrapper = wrapperTag ? Object.assign(element(), { tagName: wrapperTag }) : icon;
    if (wrapperTag) wrapper.append(icon);
    target.append(wrapper, Object.assign(element(), { id: 'next' }));
  }
  header.cells = [element(), target, ...['公文文號', '主旨', '決行日期', '結案方式', '決行長官'].map(element)];
  const rows = [1, 2, 3].map(id => ({ id, arrowId: id, eligible: eligible && id !== 3 }));
  const arrows = rows.map(() => {
    const row = element();
    const cell = element();
    const arrow = element();
    row.cells = [{ colSpan: 1 }, cell];
    row.append(cell);
    cell.append(arrow);
    return arrow;
  });
  const grid = { rows: [header], before(panel) { this.panel = panel; } };
  const messages = [];
  const runtime = {
    getManifest: () => ({ version: '0.3.0' }),
    sendMessage(message) {
      messages.push(message.type);
      return message.type === 'ARCHIVE_BATCH_STATUS' ? {} : new Promise(() => {});
    }
  };
  vm.runInNewContext(source, {
    chrome: { runtime }, archivePageAction: () => rows, setTimeout() {},
    document: {
      createElement: () => element(),
      querySelector: selector => selector === '#FKI_GRID1' ? grid : null,
      getElementById: id => arrows[id - 1]
    }
  });
  const [start, status] = grid.panel.children;
  return { target, icon, messages, start, status, checks: arrows.map(a => a.parentElement.children[1]) };
}

for (const tag of ['A', 'BUTTON']) {
  test(`全選框緊接在 ${tag} 外部`, () => {
    const { target, icon } = setup(true, true, tag);
    const [wrapper, all, next] = target.children;
    assert.equal(wrapper.tagName, tag);
    assert.deepEqual(wrapper.children, [icon]);
    assert.equal(all.className, 'qx-archive-check qx-archive-select-all');
    assert.equal(next.id, 'next');
  });
}

for (const withIcon of [true, false]) {
  test(withIcon ? '圖示後全選' : '標題格全選', () => {
    const { target, icon, messages, start, status, checks } = setup(withIcon);
    const all = target.children[withIcon ? 1 : 0];
    if (withIcon) assert.equal(target.children[0], icon);
    assert.equal(all.className, 'qx-archive-check qx-archive-select-all');
    assert.equal(all['aria-label'], '全部勾選本頁可歸檔公文');
    let stopped = false;
    all.emit('click', { stopPropagation() { stopped = true; } });
    assert.ok(stopped);
    all.checked = true;
    all.emit('change');
    assert.deepEqual(checks.map(item => item?.checked), [true, true, undefined]);
    assert.equal(status.textContent, '已勾選 2 件');
    assert.equal(start.disabled, false);
    checks[0].checked = false;
    checks[0].emit('change');
    assert.deepEqual([all.checked, all.indeterminate], [false, true]);
    checks[0].checked = true;
    checks[0].emit('change');
    assert.deepEqual([all.checked, all.indeterminate], [true, false]);
    all.checked = false;
    all.emit('change');
    assert.deepEqual(checks.map(item => item?.checked), [false, false, undefined]);
    assert.equal(start.disabled, true);
    assert.equal(status.textContent, '請勾選要核對的存查公文');
    assert.deepEqual(messages, ['ARCHIVE_BATCH_STATUS']);
    all.checked = true;
    all.emit('change');
    start.emit('click');
    assert.equal(all.disabled, true);
  });
}

test('無可歸檔公文', () => {
  assert.equal(setup(false, false).target.children.length, 0);
});
