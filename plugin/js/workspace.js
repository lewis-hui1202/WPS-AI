(function (global) {
  "use strict";

  function targetSize(screen, current = {}) {
    const availableWidth = Number(screen?.availWidth) || 1280;
    const availableHeight = Number(screen?.availHeight) || 900;
    return {
      width: Math.max(320, Math.min(Math.max(Number(current.width) || 0, 1180), availableWidth - 32)),
      height: Math.max(300, Math.min(Math.max(Number(current.height) || 0, 800), availableHeight - 64))
    };
  }

  function create({ panelIds, onExpand, onRestore, translate = (text) => text }) {
    const shell = document.querySelector(".app-shell");
    if (!shell) return null;
    const layout = document.createElement("div");
    layout.className = "function-workspace-layout";
    layout.id = "functionWorkspaceLayout";
    shell.before(layout);
    layout.appendChild(shell);
    const aside = document.createElement("aside");
    aside.id = "functionWorkspace";
    aside.className = "function-workspace hidden";
    aside.setAttribute("aria-label", translate("功能工作区"));
    const toolbar = document.createElement("div");
    toolbar.className = "function-workspace-toolbar";
    const title = document.createElement("span");
    title.textContent = translate("功能工作区");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "ghost-btn compact-btn";
    close.textContent = translate("返回聊天");
    toolbar.append(title, close);
    const content = document.createElement("div");
    content.className = "function-workspace-content";
    aside.append(toolbar, content);
    layout.appendChild(aside);
    const panels = panelIds.map((id) => document.getElementById(id)).filter(Boolean);
    let active = null;
    const activeListeners = new Set();
    let layoutOperations = Promise.resolve();
    const scheduleLayout = (fn) => {
      layoutOperations = layoutOperations.catch(() => {}).then(() => fn?.()).catch(() => {});
    };

    function closePanel(panel) {
      const originalClose = panel.querySelector(".modal-close, [data-close-modal], .settings-modal-header .icon-only");
      if (originalClose) originalClose.click();
      else panel.classList.add("hidden");
    }

    function notifyActive() {
      const open = !!active;
      for (const listener of activeListeners) {
        try { listener(open); } catch (e) {}
      }
    }

    function activate(panel) {
      if (active === panel) return;
      const hadActive = !!active;
      if (active) {
        closePanel(active);
        if (!active.classList.contains("hidden")) {
          panel.classList.add("hidden");
          return;
        }
      }
      active = panel;
      const revealWorkspace = () => {
        aside.classList.remove("hidden");
        layout.classList.add("workspace-open");
        notifyActive();
        global.dispatchEvent(new Event("resize"));
      };
      // 首次打开：先异步拉大宿主窗格，再挂上分栏布局，避免窄视口下 @media 把聊天藏掉闪一帧
      if (!hadActive) {
        scheduleLayout(async () => {
          await onExpand?.();
          revealWorkspace();
        });
      } else {
        revealWorkspace();
      }
    }

    function deactivate() {
      if (!active) return;
      active = null;
      aside.classList.add("hidden");
      layout.classList.remove("workspace-open");
      scheduleLayout(onRestore);
      notifyActive();
      global.dispatchEvent(new Event("resize"));
    }

    for (const panel of panels) {
      panel.classList.add("workspace-panel");
      panel.setAttribute("role", "region");
      panel.removeAttribute("aria-modal");
      content.appendChild(panel);
    }
    const observer = new MutationObserver((mutations) => {
      const opened = mutations.map((mutation) => mutation.target).filter((panel) => !panel.classList.contains("hidden"));
      const newest = opened[opened.length - 1];
      if (newest) activate(newest);
      else if (active?.classList.contains("hidden")) deactivate();
    });
    for (const panel of panels) observer.observe(panel, { attributes: true, attributeFilter: ["class"] });
    close.addEventListener("click", () => {
      if (!active) return;
      closePanel(active);
    });
    return {
      isOpen: () => !!active,
      contains: (id) => panels.some((panel) => panel.id === id),
      close: () => close.click(),
      onActiveChange(listener) {
        if (typeof listener !== "function") return () => {};
        activeListeners.add(listener);
        try { listener(!!active); } catch (e) {}
        return () => activeListeners.delete(listener);
      },
      // Wait for native expansion/restoration before inspecting host bounds.
      settled: () => layoutOperations
    };
  }
  global.WpsAiWorkspace = { create, targetSize };
})(window);
