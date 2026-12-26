/* Survey UI Rev1 — no external UI dependencies. Original input elements retain their IDs and values. */
(function () {
  "use strict";
  const refreshers = [];
  let activeDialog = null;
  let dialogSequence = 0;
  let toastTimer;
  let currentToast;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(className, text, onClick) {
    const node = el("button", className, text);
    node.type = "button";
    if (onClick) node.addEventListener("click", onClick);
    return node;
  }
  function change(input) {
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function getLabel(input, fallback) {
    return (input.labels && input.labels[0] && input.labels[0].textContent.trim()) || fallback;
  }
  function makeDialog(title, kind, trigger) {
    if (activeDialog && activeDialog.open) activeDialog.close();
    const returnFocus = trigger || document.activeElement;
    const dialog = el("dialog", "ui-dialog");
    dialog.dataset.kind = kind;
    const body = el("div", "ui-dialog-body");
    const header = el("div", "ui-dialog-top");
    const heading = el("h2", "", title);
    heading.id = "survey-ui-dialog-title-" + (++dialogSequence);
    heading.tabIndex = -1;
    dialog.setAttribute("aria-labelledby", heading.id);
    header.append(heading);
    if (kind !== "busy") {
      const dismiss = button("ui-dismiss", "×", () => dialog.close());
      dismiss.setAttribute("aria-label", "關閉視窗");
      header.append(dismiss);
    }
    body.append(header);
    dialog.append(body);
    dialog.addEventListener("cancel", (event) => {
      if (kind === "busy") event.preventDefault();
    });
    dialog.addEventListener("close", () => {
      const wasActive = activeDialog === dialog;
      if (wasActive) activeDialog = null;
      dialog.remove();
      if (wasActive && returnFocus && returnFocus.isConnected && !returnFocus.disabled) {
        returnFocus.focus({ preventScroll: true });
      }
    });
    document.body.append(dialog);
    const open = () => {
      activeDialog = dialog;
      dialog.showModal();
      heading.focus({ preventScroll: true });
    };
    return { dialog, body, header, open, close: () => { if (dialog.open) dialog.close(); } };
  }
  function feedback(title, message, kind = "error", trigger) {
    const modal = makeDialog(title, kind, trigger);
    const icon = el("div", "ui-icon", kind === "error" ? "!" : "✓");
    icon.setAttribute("aria-hidden", "true");
    modal.body.insertBefore(icon, modal.header);
    modal.body.append(el("p", "", message));
    const actions = el("div", "ui-dialog-actions");
    actions.append(button("ui-action ui-action-primary", "我知道了", modal.close));
    modal.body.append(actions);
    modal.open();
    return modal;
  }
  function busy(title, message) {
    const modal = makeDialog(title, "busy");
    const loader = el("div", "ui-loader");
    loader.setAttribute("aria-hidden", "true");
    modal.body.insertBefore(loader, modal.header);
    modal.body.append(el("p", "", message));
    modal.open();
    return modal;
  }
  function toast(message, state = "success") {
    clearTimeout(toastTimer);
    if (currentToast) currentToast.remove();
    const node = el("div", "ui-toast");
    node.dataset.state = state;
    node.setAttribute("role", state === "error" ? "alert" : "status");
    const icon = el("span", "ui-toast-icon", state === "error" ? "!" : "✓");
    icon.setAttribute("aria-hidden", "true");
    const close = button("ui-toast-close", "×", () => {
      node.remove(); clearTimeout(toastTimer);
    });
    close.setAttribute("aria-label", "關閉提示");
    node.append(icon, el("span", "", message), close);
    document.body.append(node);
    currentToast = node;
    toastTimer = setTimeout(() => node.remove(), state === "error" ? 6500 : 4200);
  }
  function enhanceNumber(input) {
    if (input.dataset.uiEnhanced) return;
    input.dataset.uiEnhanced = "number";
    input.inputMode = "numeric";
    const label = getLabel(input, "數量");
    const min = input.min !== "" ? Number(input.min) : 0;
    const max = input.max !== "" ? Number(input.max) : Number.MAX_SAFE_INTEGER;
    const step = Number(input.step) || 1;
    const normalized = value => Math.max(min, Math.min(max, Math.round(Number(value) || 0)));
    const wrapper = el("div", "ui-stepper");
    input.before(wrapper);
    function adjust(direction) {
      input.value = normalized(Number(input.value || 0) + direction * step);
      refresh();
      change(input);
    }
    const minus = button("ui-step-button", "−", () => adjust(-1));
    const plus = button("ui-step-button", "+", () => adjust(1));
    minus.setAttribute("aria-label", label + "：減少數量");
    plus.setAttribute("aria-label", label + "：增加數量");
    wrapper.append(minus, input, plus);
    function refresh() {
      const value = normalized(input.value);
      minus.disabled = input.disabled || value <= min;
      plus.disabled = input.disabled || value >= max;
    }
    input.addEventListener("input", () => {
      if (input.value !== "" && Number(input.value) !== normalized(input.value)) input.value = normalized(input.value);
      refresh();
    }, true);
    input.addEventListener("change", () => {
      input.value = normalized(input.value);
      refresh();
    }, true);
    input.addEventListener("blur", () => {
      if (input.value === "") { input.value = min; change(input); }
      refresh();
    });
    refreshers.push(refresh);
    refresh();
  }
  function createTrigger(input, className, label) {
    const trigger = button(className, "");
    trigger.id = input.id + "-ui";
    trigger.setAttribute("aria-haspopup", "dialog");
    const value = el("span", "ui-trigger-value");
    const chevron = el("span", "ui-chevron");
    chevron.setAttribute("aria-hidden", "true");
    trigger.append(value, chevron);
    Array.from(input.labels || []).forEach(node => { node.htmlFor = trigger.id; });
    input.before(trigger);
    input.classList.add("ui-native-hidden");
    input.setAttribute("aria-hidden", "true");
    input.tabIndex = -1;
    return { trigger, value, set(text) {
      value.textContent = text;
      trigger.setAttribute("aria-label", label + "：" + text);
      trigger.disabled = input.disabled;
    } };
  }
  function enhanceSelect(input) {
    if (input.dataset.uiEnhanced) return;
    input.dataset.uiEnhanced = "select";
    const label = getLabel(input, "請選擇");
    const ui = createTrigger(input, "ui-select", label);
    const refresh = () => ui.set(input.options[input.selectedIndex]?.textContent.trim() || "請選擇");
    ui.trigger.addEventListener("click", () => {
      const modal = makeDialog(label, "select", ui.trigger);
      const list = el("div", "ui-list");
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", label);
      Array.from(input.options).forEach((option, index) => {
        const node = button("ui-choice", option.textContent.trim(), () => {
          input.selectedIndex = index;
          refresh();
          modal.close();
          change(input);
        });
        node.disabled = option.disabled;
        node.setAttribute("aria-pressed", String(input.selectedIndex === index));
        list.append(node);
      });
      modal.body.append(list);
      modal.open();
    });
    input.addEventListener("change", refresh);
    refreshers.push(refresh);
    refresh();
  }
  function enhanceTime(input) {
    if (input.dataset.uiEnhanced) return;
    input.dataset.uiEnhanced = "time";
    const label = getLabel(input, "選擇時間");
    const ui = createTrigger(input, "ui-time-trigger", label);
    const format = value => String(value).padStart(2, "0");
    const refresh = () => ui.set(input.value || "選擇時間");
    ui.trigger.addEventListener("click", () => {
      const parts = (input.value || "00:00").split(":").map(Number);
      const values = [parts[0] || 0, parts[1] || 0];
      const modal = makeDialog(label, "time", ui.trigger);
      const preview = el("div", "ui-time-preview");
      preview.setAttribute("aria-live", "polite");
      const updatePreview = () => { preview.textContent = values.map(format).join(":"); };
      updatePreview();
      const grid = el("div", "ui-time-grid");
      const scrollers = [];
      [24, 60].forEach((length, column) => {
        const parent = el("div", "ui-time-column");
        const name = column === 0 ? "小時（24 小時制）" : "分鐘";
        parent.append(el("div", "ui-time-caption", name));
        const options = el("div", "ui-time-options");
        options.setAttribute("role", "group");
        options.setAttribute("aria-label", name);
        const nodes = [];
        function choose(index, focus = false) {
          values[column] = index;
          nodes.forEach((node, i) => {
            node.setAttribute("aria-pressed", String(i === index));
            node.tabIndex = i === index ? 0 : -1;
          });
          updatePreview();
          if (focus) {
            nodes[index].focus({ preventScroll: true });
            nodes[index].scrollIntoView({ block: "nearest" });
          }
        }
        for (let i = 0; i < length; i++) {
          const node = button("ui-choice", format(i), () => choose(i));
          node.setAttribute("aria-pressed", String(i === values[column]));
          node.setAttribute("aria-label", format(i) + (column === 0 ? " 時" : " 分"));
          node.tabIndex = i === values[column] ? 0 : -1;
          node.addEventListener("keydown", event => {
            let index = i;
            if (event.key === "ArrowDown") index = (i + 1) % length;
            else if (event.key === "ArrowUp") index = (i + length - 1) % length;
            else if (event.key === "Home") index = 0;
            else if (event.key === "End") index = length - 1;
            else return;
            event.preventDefault();
            choose(index, true);
          });
          nodes.push(node);
          options.append(node);
        }
        parent.append(options);
        grid.append(parent);
        scrollers.push(() => {
          const selected = nodes[values[column]];
          if (selected) options.scrollTop = selected.offsetTop - options.firstElementChild.offsetTop;
        });
      });
      const actions = el("div", "ui-dialog-actions");
      actions.append(button("ui-action ui-action-secondary", "取消", modal.close),
        button("ui-action ui-action-primary", "確認時間", () => {
          input.value = values.map(format).join(":");
          refresh();
          modal.close();
          change(input);
        }));
      modal.body.append(preview, grid, actions);
      modal.open();
      scrollers.forEach(fn => fn());
    });
    input.addEventListener("change", refresh);
    refreshers.push(refresh);
    refresh();
  }
  function enhancePassword(input) {
    if (input.dataset.uiEnhanced) return;
    input.dataset.uiEnhanced = "password";
    const container = el("div", "ui-password");
    input.before(container);
    const toggle = button("ui-password-button", "顯示", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.textContent = show ? "隱藏" : "顯示";
      toggle.setAttribute("aria-label", show ? "隱藏管理 Token" : "顯示管理 Token");
      toggle.setAttribute("aria-pressed", String(show));
    });
    toggle.setAttribute("aria-label", "顯示管理 Token");
    toggle.setAttribute("aria-pressed", "false");
    container.append(input, toggle);
  }
  function refresh() { refreshers.forEach(fn => fn()); }
  function enhance() {
    document.querySelectorAll('input[type="number"]').forEach(enhanceNumber);
    document.querySelectorAll("select").forEach(enhanceSelect);
    document.querySelectorAll('input[type="time"]').forEach(enhanceTime);
    document.querySelectorAll('input[type="password"]').forEach(enhancePassword);
    document.querySelectorAll(".switch input[type='checkbox']").forEach(node => node.setAttribute("role", "switch"));
  }
  window.SurveyUI = { busy, feedback, toast, refresh };
  enhance();
})();
