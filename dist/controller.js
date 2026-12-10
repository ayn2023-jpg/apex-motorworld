export function readController() {
  try {
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (pad?.connected && pad.mapping === 'standard') return pad;
    }
  } catch {
    // The runtime or its permissions policy can disable the Gamepad API.
  }
  return null;
}

export function controllerMenus(getSurface, onConnect) {
  let frame = 0;
  let last = 0;
  let held = new Set();
  let picker;
  let lastDirection = -1;
  let repeatAt = 0;
  let connected = false;
  const selectors = 'button:not(:disabled), a[href], select:not(:disabled), input:not(:disabled):not([type="file"]), summary';
  function controls(surface) {
    return [...surface.querySelectorAll(selectors)].filter(element =>
      element.getClientRects().length && !element.closest('[inert]') && element.tabIndex >= 0);
  }
  function move(surface, direction) {
    const items = controls(surface);
    const active = document.activeElement;
    if (!items.includes(active)) {
      const first = items.find(el => el.matches('.start, #resume, [aria-current="page"]')) ?? items[0];
      first?.focus();
      return;
    }
    const origin = active.getBoundingClientRect();
    const x = origin.left + origin.width / 2;
    const y = origin.top + origin.height / 2;
    const horizontal = direction >= 2;
    const sign = direction % 2 ? 1 : -1;
    let best = Infinity;
    let destination;
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - x;
      const dy = rect.top + rect.height / 2 - y;
      const forward = (horizontal ? dx : dy) * sign;
      if (forward <= 5) continue;
      const cross = Math.abs(horizontal ? dy : dx);
      const score = forward + cross * 2.8;
      if (score < best) { best = score; destination = item; }
    }
    destination?.focus();
  }
  function choose(select) {
    if (!picker) {
      picker = document.createElement('dialog');
      picker.className = 'controller-picker';
      picker.id = 'controller-options';
      picker.setAttribute('aria-labelledby', 'controller-option-heading');
      document.body.append(picker);
    }
    const title = document.createElement('h2');
    title.id = 'controller-option-heading';
    title.textContent = select.labels[0]?.querySelector('span')?.childNodes[0]?.textContent?.trim()
      || select.labels[0]?.textContent.trim() || 'Choose an option';
    const list = document.createElement('div');
    let selected;
    for (const option of select.options) {
      if (option.disabled || option.closest('optgroup')?.disabled) continue;
      const button = document.createElement('button');
      button.className = 'secondary';
      button.type = 'button';
      button.textContent = option.textContent;
      button.setAttribute('aria-pressed', String(option.selected));
      if (option.selected) selected = button;
      button.onclick = () => {
        if (select.value !== option.value) {
          select.value = option.value;
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        picker.close();
      };
      list.append(button);
    }
    const close = document.createElement('button');
    close.className = 'secondary';
    close.textContent = 'Cancel';
    close.onclick = () => picker.close();
    picker.replaceChildren(title, list, close);
    picker.showModal();
    (selected ?? list.firstElementChild ?? close).focus();
  }
  function scan(now) {
    frame = 0;
    if (now - last < 25) {
      frame = requestAnimationFrame(scan);
      return;
    }
    last = now;
    const pad = readController();
    if (connected !== !!pad) {
      connected = !!pad;
      onConnect(connected);
    }
    if (!pad) { held.clear(); return; }
    const pressed = new Set();
    for (const index of [0, 1, 12, 13, 14, 15]) {
      if (pad.buttons[index]?.pressed) pressed.add(index);
    }
    const surface = picker?.open ? picker : getSurface();
    const direction = [12, 13, 14, 15].findIndex(index => pressed.has(index));
    if (surface) {
      if (direction !== -1 && (direction !== lastDirection || now >= repeatAt)) {
        move(surface, direction);
        repeatAt = now + (direction === lastDirection ? 135 : 330);
      }
      if (pressed.has(1) && !held.has(1)) {
        if (surface instanceof HTMLDialogElement) surface.close();
        else surface.querySelector('#resume, #cancel-load')?.click();
      } else if (pressed.has(0) && !held.has(0)) {
        const active = document.activeElement;
        if (controls(surface).includes(active)) {
          if (active instanceof HTMLSelectElement) choose(active);
          else active.click();
        } else (surface.querySelector('#resume, .desktop-session .start, .hero-actions .start') ?? controls(surface)[0])?.focus();
      }
    }
    held = pressed;
    lastDirection = direction;
    frame = requestAnimationFrame(scan);
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(scan); };
  window.addEventListener('gamepadconnected', wake);
  window.addEventListener('gamepaddisconnected', wake);
  wake();
}
