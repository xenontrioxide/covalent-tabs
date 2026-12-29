(() => {
  const api = acquireVsCodeApi();
  const root = document.querySelector('main');
  if (!root) {
    return;
  }
  const collapsed = new Set(api.getState()?.collapsed || []);
  /** @type {Map<string, (expanded: boolean) => void>} */
  const folders = new Map();
  let lastActive = '';
  /** @param {string} action @param {string} [key] */
  const send = (action, key) => api.postMessage({ action, key });

  /**
   * @param {ParentNode} parent
   * @param {string} tag
   * @param {string} className
   * @param {string} [text]
   */
  function add(parent, tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text) {
      element.textContent = text;
    }
    parent.appendChild(element);
    return element;
  }

  /** @param {HTMLElement} parent @param {string} label @param {() => void} unpin */
  function addPin(parent, label, unpin) {
    const pin = add(parent, 'button', 'pin');
    pin.title = label;
    pin.setAttribute('aria-label', label);
    pin.onclick = unpin;
    pin.onauxclick = event => event.stopPropagation();
  }

  let fontRequested = false;

  /** @param {import('../src/model').SidebarModel} model */
  const render = model => {
    const { groups, icons, showFileBars, font, mix } = model;
    root.className = showFileBars ? 'with-bars' : '';
    if (font && !fontRequested) {
      fontRequested = true;
      new FontFace('Seti', 'url("' + font + '")')
        .load()
        .then(face => {
          document.fonts.add(face);
          document.body.classList.add('seti-ready');
        })
        .catch(error => {
          console.error('Covalent Tabs could not load the Seti font', error);
        });
    }
    const focused = document.activeElement;
    const previous = focused instanceof HTMLElement ? focused.dataset.key : undefined;
    const oldScroll = window.scrollY;
    const activeKey = groups.flatMap(g => g.files).find(f => f.active)?.key;
    const page = document.createDocumentFragment();
    if (!groups.length) {
      add(page, 'p', 'info', 'Open a file to see it here.');
    }
    folders.clear();
    for (const group of groups) {
      const section = add(page, 'section', 'group');
      const header = add(section, 'div', 'header');
      const heading = add(header, 'button', 'heading');
      heading.dataset.key = group.id;
      const folder = add(heading, 'span', 'folder');
      folder.setAttribute('aria-hidden', 'true');
      folder.style.color = group.color;
      add(heading, 'span', 'name', group.label);
      add(heading, 'span', 'count', '(' + group.files.length + ')');
      if (group.parent) {
        add(heading, 'span', 'parent', group.parent);
      }
      if (group.pinned) {
        addPin(header, 'Unpin target ' + group.label, () => send('unpinTarget', group.id));
      }
      const list = add(section, 'div', 'files');
      /** @param {boolean} expanded */
      const setExpanded = expanded => {
        list.hidden = !expanded;
        heading.setAttribute('aria-expanded', String(expanded));
        header.dataset.vscodeContext = JSON.stringify({
          webviewSection: 'folder',
          covalentTabsGroupId: group.id,
          covalentTabsHasDirectory: group.hasDirectory,
          covalentTabsIsTarget: group.isTarget,
          covalentTabsPinned: group.pinned,
          covalentTabsExpanded: expanded
        });
        if (expanded) {
          collapsed.delete(group.id);
        } else {
          collapsed.add(group.id);
        }
      };
      folders.set(group.id, setExpanded);
      setExpanded(!collapsed.has(group.id));
      heading.onclick = () => {
        setExpanded(list.hidden);
        api.setState({ collapsed: [...collapsed] });
      };
      heading.onkeydown = event => {
        if (event.key === 'ArrowLeft' && !list.hidden) {
          heading.click();
        }
        if (event.key === 'ArrowRight') {
          if (list.hidden) {
            heading.click();
          } else {
            list.querySelector('button')?.focus();
          }
        }
      };
      for (const file of group.files) {
        const row = add(list, 'div', file.active ? 'file active' : 'file');
        row.style.setProperty('--accent', file.color);
        row.title = file.title;
        row.dataset.vscodeContext = JSON.stringify({
          webviewSection: 'file',
          covalentTabsGroupId: group.id,
          covalentTabsPinned: file.pinned,
          covalentTabsFileKey: file.key
        });
        const open = add(row, 'button', 'open');
        open.dataset.key = file.key;
        if (file.active) {
          open.setAttribute('aria-current', 'true');
        }
        const icon = add(open, 'span', 'symbol', file.icon?.text);
        if (file.icon) {
          icon.style.color = file.icon.color;
        }
        icon.setAttribute('aria-hidden', 'true');
        add(open, 'span', 'name', file.label);
        open.onclick = () => send('open', file.key);
        open.onkeydown = e => {
          if (e.key === 'ArrowLeft') {
            heading.focus();
          }
          if (e.key === 'Delete') {
            send('close', file.key);
          }
        };
        row.onauxclick = e => {
          if (e.button === 1) {
            send('close', file.key);
          }
        };
        if (file.count > 1) {
          if (mix) {
            row.className += ' shared';
          }
          add(open, 'span', 'details', file.count + ' targets');
          const targetLabel = mix ? icons.sharedTarget : icons.cross + file.count;
          const pick = add(row, 'button', 'owners', targetLabel);
          pick.title = 'Choose display target';
          pick.setAttribute('aria-label', 'Choose display target for ' + file.label);
          pick.onclick = () => send('choose', file.key);
        }
        if (file.pinned) {
          addPin(row, 'Unpin tab ' + file.label, () => send('unpinTab', file.key));
        }
        const close = add(row, 'button', 'close', icons.cross);
        close.title = 'Close ' + file.label;
        close.setAttribute('aria-label', close.title);
        close.onclick = () => send('close', file.key);
      }
    }
    root.replaceChildren(page);
    window.scrollTo(0, oldScroll);
    if (previous) {
      const buttons = [...root.querySelectorAll('button')];
      buttons.find(button => button.dataset.key === previous)?.focus({ preventScroll: true });
    }
    if (activeKey && activeKey !== lastActive) {
      const active = [...root.querySelectorAll('.active')].filter(
        row => row instanceof HTMLElement && row.offsetHeight
      );
      if (
        !active.some(
          r => r.getBoundingClientRect().top >= 0 && r.getBoundingClientRect().bottom <= innerHeight
        )
      ) {
        active[0]?.scrollIntoView({ block: 'nearest' });
      }
    }
    lastActive = activeKey ?? '';
  };

  document.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      return;
    }
    const rows = [...root.querySelectorAll('button')].filter(
      button => button.dataset.key && button.offsetHeight
    );
    const current = rows.findIndex(button => button === document.activeElement);
    const next =
      {
        Home: 0,
        End: rows.length - 1,
        ArrowDown: current + 1,
        ArrowUp: current - 1
      }[e.key] ?? current;
    e.preventDefault();
    rows[Math.max(0, Math.min(next, rows.length - 1))]?.focus();
  });
  window.addEventListener('message', event => {
    /** @type {import('../src/model').SidebarModel | import('../src/model').FolderUpdate} */
    const message = event.data;
    if ('folderIds' in message) {
      for (const id of message.folderIds) {
        folders.get(id)?.(message.expanded);
      }
      api.setState({ collapsed: [...collapsed] });
    } else {
      render(message);
    }
  });
  send('ready');
})();
