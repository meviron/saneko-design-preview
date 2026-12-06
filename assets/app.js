/* СанЭко: static preview interactions. Only an explicit city choice persists per tab; forms never send or store their contents. */
(() => {
  "use strict";

  const normalize = (value) => String(value || "")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();

  // Capture before form-level handlers. A demo must never submit entered details.
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.matches("[data-demo-form]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const status = form.querySelector("[data-form-status]")
      || form.closest("dialog")?.querySelector("[data-form-status]");
    if (status) {
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.textContent = "Это демонстрация. Заявка не отправлена.";
      status.hidden = false;
    }
    form.reset();
  }, true);

  function initializeCityPreference(onChange) {
    const key = "saneko.preview.city.v1";
    const cities = new Map();
    document.querySelectorAll('#city-dialog a[data-city-slug][data-city-name]').forEach((link) => {
      if (link.origin !== location.origin) return;
      cities.set(link.dataset.citySlug, { slug: link.dataset.citySlug, name: link.dataset.cityName, path: link.pathname });
    });
    if (!cities.size) return;
    const pageCity = cities.get(document.body.dataset.pageCity);
    let appliedSlug;

    function savedCity() {
      try {
        const slug = sessionStorage.getItem(key);
        if (slug && !cities.has(slug)) sessionStorage.removeItem(key);
        return cities.get(slug);
      } catch { return undefined; } // Blocked storage must not break the page or form.
    }

    function applyCity(city) {
      const slug = city?.slug || "";
      if (slug === appliedSlug) return;
      appliedSlug = slug;
      const name = city?.name || "";
      document.querySelectorAll(".city-trigger").forEach((trigger) => {
        const label = trigger.querySelector(".city-label");
        if (label) label.textContent = name || "Ваш город";
        const action = name ? `Город: ${name}. Выбрать другой` : "Ваш город. Выбрать город";
        trigger.setAttribute("aria-label", action);
        trigger.setAttribute("title", action);
      });
      document.querySelectorAll("input[data-lead-city]").forEach((input) => {
        // Native reset/close/demo submit return to the selected city, not the
        // route's original default. Manual form edits never change this choice.
        input.defaultValue = name;
        input.value = name;
      });
      onChange();
    }

    const syncCity = () => applyCity(savedCity() || pageCity);
    syncCity();
    window.addEventListener("pageshow", syncCity);
    window.addEventListener("storage", (event) => {
      if (event.key !== key && event.key !== null) return;
      try { if (event.storageArea !== sessionStorage) return; } catch { return; }
      syncCity(); // Keep the same-tab preview frame and its outer shell in sync.
    });

    document.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[data-city-slug]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")
        || (link.target && link.target.toLowerCase() !== "_self")) return;
      const city = cities.get(link.dataset.citySlug);
      if (!city || link.origin !== location.origin || link.pathname !== city.path) return;
      try { sessionStorage.setItem(key, city.slug); }
      catch {
        // Do not resurrect a previous choice if this replacement cannot be saved.
        try { sessionStorage.removeItem(key); } catch { /* Storage is unavailable. */ }
      }
      applyCity(city);
      const dialog = link.closest("dialog");
      if (dialog instanceof HTMLDialogElement && dialog.open) dialog.close();
      // Keep native link navigation, including the GitHub Pages project prefix.
    });
  }

  function initialize() {
    if (document.documentElement.dataset.interactionsReady === "true") return;

    const dialogs = [...document.querySelectorAll("dialog[id]")];
    const returnTargets = new WeakMap();
    let activeDialog = null;
    let scrollLock = null;
    const mobileScreen = window.matchMedia("(max-width: 800px), (max-width: 1030px) and (max-height: 550px)");
    const viewport = window.visualViewport;
    const shellHeader = document.querySelector(".site-header");
    const shellDock = document.querySelector(".bottom-nav");
    let mobileLayoutPending = false;

    function setMeasuredStyle(element, name, value) {
      if (value === null) {
        if (element.style.getPropertyValue(name)) element.style.removeProperty(name);
      } else if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
    }

    function clearSheetViewport(dialog) {
      setMeasuredStyle(dialog, "--sheet-viewport-height", null);
      setMeasuredStyle(dialog, "--sheet-viewport-bottom", null);
    }

    function keepFieldVisible(dialog) {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !field.matches("input, select, textarea") || !dialog.contains(field)) return;
      const content = field.closest(".dialog-content");
      if (!content || !dialog.contains(content)) return;
      const bounds = content.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      const top = bounds.top + 8, bottom = bounds.bottom - 8;
      if (bottom <= top || (box.top < top && box.bottom > bottom)) return;
      // Move only the sheet's scrollport, never a document ancestor or the input focus.
      if (box.top < top) content.scrollTop += box.top - top;
      else if (box.bottom > bottom) content.scrollTop += Math.min(box.bottom - bottom, box.top - top);
    }

    function updateMobileLayout() {
      mobileLayoutPending = false;
      const root = document.documentElement;
      if (mobileScreen.matches) {
        if (shellHeader) {
          setMeasuredStyle(root, "--mobile-header-height", `${shellHeader.getBoundingClientRect().height}px`);
        }
        if (shellDock) {
          const height = shellDock.getBoundingClientRect().height;
          const bottom = Math.max(0, Number.parseFloat(getComputedStyle(shellDock).bottom) || 0);
          setMeasuredStyle(root, "--mobile-dock-space", `${height ? height + bottom + 12 : 0}px`);
        }
      } else {
        setMeasuredStyle(root, "--mobile-header-height", null);
        setMeasuredStyle(root, "--mobile-dock-space", null);
      }

      // Pinch zoom belongs to the browser. Keyboard geometry applies only at normal scale.
      const adjustSheet = mobileScreen.matches && (!viewport || Math.abs(viewport.scale - 1) <= 0.01);
      for (const dialog of dialogs) {
        if (dialog !== activeDialog || !dialog.open || !adjustSheet) clearSheetViewport(dialog);
      }
      if (!activeDialog?.open || !adjustSheet) return;
      if (viewport && viewport.height > 0) {
        setMeasuredStyle(activeDialog, "--sheet-viewport-height", `${viewport.height}px`);
        setMeasuredStyle(activeDialog, "--sheet-viewport-bottom", `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
      } else clearSheetViewport(activeDialog);
      keepFieldVisible(activeDialog);
    }

    function scheduleMobileLayout() {
      if (mobileLayoutPending) return;
      mobileLayoutPending = true;
      requestAnimationFrame(updateMobileLayout);
    }

    if (typeof ResizeObserver === "function") {
      const shellObserver = new ResizeObserver(scheduleMobileLayout);
      if (shellHeader) shellObserver.observe(shellHeader, { box: "border-box" });
      if (shellDock) shellObserver.observe(shellDock, { box: "border-box" });
    }
    mobileScreen.addEventListener("change", scheduleMobileLayout);
    window.addEventListener("resize", scheduleMobileLayout, { passive: true });
    window.addEventListener("orientationchange", scheduleMobileLayout, { passive: true });
    viewport?.addEventListener("resize", scheduleMobileLayout, { passive: true });
    viewport?.addEventListener("scroll", scheduleMobileLayout, { passive: true });
    document.addEventListener("focusin", (event) => {
      if (activeDialog?.contains(event.target)) scheduleMobileLayout();
    });
    document.fonts?.ready.then(scheduleMobileLayout);
    scheduleMobileLayout();

    function lockScroll() {
      if (scrollLock) return;
      const body = document.body;
      const keys = ["position", "top", "left", "right", "width", "box-sizing", "overflow", "padding-right"];
      const originalStyles = keys.map((key) => [key, body.style.getPropertyValue(key), body.style.getPropertyPriority(key)]);
      const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      const paddingRight = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;
      scrollLock = { x: window.scrollX, y: window.scrollY, originalStyles };
      body.style.position = "fixed";
      body.style.top = `${-scrollLock.y}px`;
      body.style.left = `${-scrollLock.x}px`;
      body.style.right = "auto";
      body.style.width = "100%";
      body.style.boxSizing = "border-box";
      body.style.overflow = "hidden";
      body.style.paddingRight = `${paddingRight + scrollbarWidth}px`;
    }

    function unlockScroll() {
      if (!scrollLock) return;
      const saved = scrollLock;
      scrollLock = null;
      for (const [key, value, priority] of saved.originalStyles) {
        if (value) document.body.style.setProperty(key, value, priority);
        else document.body.style.removeProperty(key);
      }
      const rootStyle = document.documentElement.style;
      const behavior = rootStyle.getPropertyValue("scroll-behavior");
      const priority = rootStyle.getPropertyPriority("scroll-behavior");
      rootStyle.setProperty("scroll-behavior", "auto", "important");
      window.scrollTo(saved.x, saved.y);
      if (behavior) rootStyle.setProperty("scroll-behavior", behavior, priority);
      else rootStyle.removeProperty("scroll-behavior");
    }

    function setExpanded(dialog, expanded) {
      document.querySelectorAll("[data-open-dialog]").forEach((button) => {
        if (button.dataset.openDialog.replace(/^#/, "") === dialog.id) {
          button.setAttribute("aria-expanded", String(expanded));
        }
      });
    }

    function closeMegaMenus(except = null) {
      document.querySelectorAll("details[data-mega][open]").forEach((details) => {
        if (details !== except) details.open = false;
      });
    }

    function canRestoreFocus(element) {
      return element instanceof HTMLElement && element.isConnected
        && !element.closest("dialog:not([open]), [inert]")
        && element.getClientRects().length > 0;
    }

    function resetDialogForms(dialog) {
      dialog.querySelectorAll("[data-demo-form]").forEach((form) => {
        form.reset();
        form.querySelectorAll("option[data-transient-service]").forEach((option) => option.remove());
      });
      dialog.querySelectorAll("[data-form-status]").forEach((status) => {
        status.textContent = "";
        status.hidden = true;
      });
    }

    function copyService(dialog, value) {
      if (!value) return;
      const select = dialog.querySelector('select[name="service"]');
      if (!select) return;
      let option = [...select.options].find((item) => normalize(item.value) === normalize(value)
        || normalize(item.textContent) === normalize(value));
      if (!option) {
        option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        option.dataset.transientService = "";
        select.append(option);
      }
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function openDialog(dialog, opener) {
      if (!(dialog instanceof HTMLDialogElement) || typeof dialog.showModal !== "function") return;
      if (dialog.open && dialog === activeDialog) return;
      closeMegaMenus();

      // When moving from the menu into another dialog, return to the visible menu trigger.
      const parentDialog = opener?.closest("dialog");
      const returnTarget = parentDialog ? returnTargets.get(parentDialog) : opener;
      returnTargets.set(dialog, returnTarget || document.activeElement);
      activeDialog = dialog;
      for (const other of dialogs) {
        if (other !== dialog && other.open) other.close();
      }
      lockScroll();
      const leadTitle = dialog.querySelector("[data-lead-title]");
      if (leadTitle) leadTitle.textContent = opener?.dataset.leadIntent === "callback" ? "Заказать звонок" : "Расчёт стоимости";
      if (!dialog.open) dialog.showModal();
      const content = dialog.querySelector(".dialog-content");
      if (content) content.scrollTop = 0;
      setExpanded(dialog, true);
      copyService(dialog, opener?.dataset.leadService);
      const initialFocus = dialog.querySelector("[data-dialog-initial-focus]");
      if (initialFocus instanceof HTMLElement) initialFocus.focus({ preventScroll: true });
      scheduleMobileLayout();
    }

    dialogs.forEach((dialog) => {
      dialog.setAttribute("aria-modal", "true");
      dialog.addEventListener("close", () => {
        // A queued close event must not reset a dialog that has already reopened.
        if (dialog.open) return;
        clearSheetViewport(dialog);
        setExpanded(dialog, false);
        resetDialogForms(dialog);
        if (activeDialog !== dialog) return;
        activeDialog = null;
        if (dialogs.some((item) => item.open)) return;
        unlockScroll();
        const opener = returnTargets.get(dialog);
        if (canRestoreFocus(opener)) opener.focus({ preventScroll: true });
      });
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right
          || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
      });
    });

    document.querySelectorAll("[data-open-dialog]").forEach((button) => {
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-controls", button.dataset.openDialog.replace(/^#/, ""));
      button.setAttribute("aria-expanded", "false");
    });

    document.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const closeButton = event.target.closest("[data-close-dialog]");
      if (closeButton) {
        const targetId = closeButton.dataset.closeDialog.replace(/^#/, "");
        const dialog = targetId ? document.getElementById(targetId) : closeButton.closest("dialog");
        if (dialog instanceof HTMLDialogElement && dialog.open) {
          event.preventDefault();
          dialog.close();
        }
        return;
      }
      const opener = event.target.closest("[data-open-dialog], [data-lead-service]");
      if (opener) {
        const id = (opener.dataset.openDialog || "lead-dialog").replace(/^#/, "");
        const dialog = document.getElementById(id);
        if (dialog instanceof HTMLDialogElement) {
          event.preventDefault();
          openDialog(dialog, opener);
        }
        return;
      }
      if (!event.target.closest("details[data-mega]")) closeMegaMenus();
    });

    document.querySelectorAll("details[data-mega]").forEach((details) => {
      details.addEventListener("toggle", () => {
        if (details.open) closeMegaMenus(details);
      });
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Tab" && activeDialog?.open && !event.altKey && !event.ctrlKey && !event.metaKey) {
        // Native modal inertness protects page content; wrap the edges explicitly so
        // keyboard users stay in the task instead of landing in browser chrome.
        const focusable = [...activeDialog.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")]
          .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled")
            && !element.closest("[hidden], [inert]") && element.getClientRects().length > 0);
        const current = document.activeElement;
        if (!focusable.length) {
          event.preventDefault();
          activeDialog.focus({ preventScroll: true });
        } else if (event.shiftKey && (current === focusable[0] || !focusable.includes(current))) {
          event.preventDefault();
          focusable.at(-1).focus({ preventScroll: true });
        } else if (!event.shiftKey && current === focusable.at(-1)) {
          event.preventDefault();
          focusable[0].focus({ preventScroll: true });
        }
        return;
      }
      if (event.key !== "Escape" || activeDialog?.open) return;
      const focusedMenu = document.activeElement?.closest("details[data-mega][open]");
      closeMegaMenus();
      focusedMenu?.querySelector("summary")?.focus({ preventScroll: true });
    });

    document.querySelectorAll("[data-city-search]").forEach((input) => {
      const scope = input.closest("[data-city-filter], dialog") || document;
      const cities = [...scope.querySelectorAll("[data-city-name]")];
      const update = () => {
        const query = normalize(input.value);
        let count = 0;
        cities.forEach((city) => {
          const matches = normalize(city.dataset.cityName || city.textContent).includes(query);
          (city.closest("[data-city-item]") || city).hidden = !matches;
          if (matches) count += 1;
        });
        scope.querySelectorAll("[data-city-count]").forEach((node) => { node.textContent = String(count); });
        scope.querySelectorAll("[data-city-empty]").forEach((node) => { node.hidden = count !== 0; });
      };
      input.addEventListener("input", update);
      update();
    });

    const catalogScopes = [...document.querySelectorAll("[data-service-catalog]")];
    if (!catalogScopes.length) catalogScopes.push(document);
    catalogScopes.forEach((scope) => {
      const cards = [...scope.querySelectorAll("[data-service-card]")];
      if (!cards.length) return;
      const input = scope.querySelector("[data-service-search]");
      const buttons = [...scope.querySelectorAll("[data-filter]")];
      let selected = buttons.find((button) => button.getAttribute("aria-pressed") === "true")?.dataset.filter || "all";
      const update = () => {
        const query = normalize(input?.value);
        let count = 0;
        cards.forEach((card) => {
          const categories = normalize(card.dataset.category).split(/[\s,;|]+/);
          const categoryMatches = ["all", "*", ""].includes(selected) || categories.includes(normalize(selected));
          const queryMatches = normalize(card.dataset.search || card.textContent).includes(query);
          card.hidden = !(categoryMatches && queryMatches);
          if (!card.hidden) count += 1;
        });
        buttons.forEach((button) => {
          const pressed = button.dataset.filter === selected;
          button.setAttribute("aria-pressed", String(pressed));
          button.classList.toggle("is-active", pressed);
        });
        scope.querySelectorAll("[data-service-count]").forEach((node) => { node.textContent = String(count); });
        scope.querySelectorAll("[data-service-empty]").forEach((node) => { node.hidden = count !== 0; });
      };
      input?.addEventListener("input", update);
      buttons.forEach((button) => button.addEventListener("click", (event) => {
        event.preventDefault();
        selected = button.dataset.filter || "all";
        update();
      }));
      update();
    });

    document.querySelectorAll("details.toc").forEach((toc) => {
      const summary = toc.querySelector(":scope > summary");
      const entries = [...toc.querySelectorAll('a[href^="#"]')].map((link) => {
        let target;
        try { target = document.getElementById(decodeURIComponent(link.hash.slice(1))); }
        catch { /* An invalid fragment must not break other page interactions. */ }
        return { link, target };
      }).filter(({ target }) => target);
      if (!summary || !entries.length) return;
      const desktop = window.matchMedia("(min-width: 1031px)");
      let mobileOpen = false;
      let activeLink = null;
      let updatePending = false;

      function updateReadingPosition() {
        updatePending = false;
        const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom || 0;
        const readingLine = Math.max(0, headerBottom) + 32;
        let current = entries[0];
        for (const entry of entries) {
          if (entry.target.getBoundingClientRect().top <= readingLine) current = entry;
          else break;
        }
        if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) current = entries.at(-1);
        if (current.link === activeLink) return;
        activeLink = current.link;
        entries.forEach(({ link }) => {
          const active = link === activeLink;
          link.classList.toggle("is-active", active);
          if (active) link.setAttribute("aria-current", "location");
          else link.removeAttribute("aria-current");
        });
        if (!desktop.matches) return;
        // Move only the contents' own scrollport; never pull the article away from the reader.
        const box = activeLink.getBoundingClientRect();
        const viewport = toc.getBoundingClientRect();
        const top = summary.getBoundingClientRect().bottom + 6;
        const bottom = viewport.bottom - 8;
        if (box.top < top) toc.scrollTop -= top - box.top;
        else if (box.bottom > bottom) toc.scrollTop += box.bottom - bottom;
      }

      function scheduleReadingUpdate() {
        if (updatePending) return;
        updatePending = true;
        requestAnimationFrame(updateReadingPosition);
      }

      function setContentsMode() {
        toc.open = desktop.matches || mobileOpen;
        if (desktop.matches) {
          summary.setAttribute("aria-disabled", "true");
          summary.setAttribute("tabindex", "-1");
        } else {
          summary.removeAttribute("aria-disabled");
          summary.removeAttribute("tabindex");
        }
        activeLink = null;
        scheduleReadingUpdate();
      }

      summary.addEventListener("click", (event) => {
        if (desktop.matches) event.preventDefault();
      });
      toc.addEventListener("toggle", () => {
        if (desktop.matches) {
          if (!toc.open) toc.open = true;
        } else mobileOpen = toc.open;
        scheduleReadingUpdate();
      });
      desktop.addEventListener("change", setContentsMode);
      window.addEventListener("scroll", scheduleReadingUpdate, { passive: true });
      window.addEventListener("resize", () => { activeLink = null; scheduleReadingUpdate(); }, { passive: true });
      window.addEventListener("hashchange", scheduleReadingUpdate);
      const content = toc.closest(".content-layout")?.querySelector(".content-main");
      if (content) new ResizeObserver(scheduleReadingUpdate).observe(content);
      document.fonts?.ready.then(scheduleReadingUpdate);
      setContentsMode();
    });

    document.querySelectorAll(".faq-list[data-faq-group]").forEach((group) => {
      const items = [...group.children].filter((node) => node instanceof HTMLDetailsElement);
      if (!items.length) return;
      let measurePending = false;
      const firstOpen = items.find((item) => item.open);
      items.forEach((item) => { item.open = item === firstOpen; });

      function measureAnswers() {
        measurePending = false;
        const width = group.getBoundingClientRect().width;
        if (!width) return;
        // Measure the real styles at the current width without opening live answers,
        // moving keyboard focus, or briefly exposing hidden content to assistive tools.
        const probe = group.cloneNode(true);
        probe.removeAttribute("id");
        probe.removeAttribute("data-faq-group");
        probe.removeAttribute("data-faq-ready");
        probe.dataset.faqMeasure = "";
        probe.querySelectorAll("[id], [name]").forEach((node) => {
          node.removeAttribute("id");
          node.removeAttribute("name");
        });
        probe.inert = true;
        probe.setAttribute("aria-hidden", "true");
        Object.assign(probe.style, {
          position: "absolute", top: "0", left: "0", width: `${width}px`,
          maxWidth: "none", minBlockSize: "0", height: "auto", margin: "0",
          visibility: "hidden", pointerEvents: "none",
        });
        const samples = [...probe.children].filter((node) => node instanceof HTMLDetailsElement);
        samples.forEach((item) => { item.open = false; });
        group.after(probe);
        const collapsedHeight = probe.getBoundingClientRect().height;
        let height = collapsedHeight;
        for (const [index, item] of samples.entries()) {
          item.open = true;
          const expandedHeight = probe.getBoundingClientRect().height;
          // Numeric endpoints also animate in engines without interpolate-size.
          items[index].style.setProperty("--faq-answer-height", `${Math.max(0, expandedHeight - collapsedHeight)}px`);
          height = Math.max(height, expandedHeight);
          item.open = false;
        }
        probe.remove();
        group.style.setProperty("--faq-height", `${Math.ceil(height)}px`);
        group.dataset.faqReady = "true";
      }

      function scheduleMeasurement() {
        if (measurePending) return;
        measurePending = true;
        requestAnimationFrame(measureAnswers);
      }

      group.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const summary = event.target.closest("summary");
        const item = summary?.parentElement;
        if (!items.includes(item) || event.target.closest("a, button, input, select, textarea")) return;
        event.preventDefault();
        const opening = !item.open;
        // A single event updates every disclosure before the browser paints either state.
        items.forEach((other) => { other.open = opening && other === item; });
      });
      items.forEach((item) => item.addEventListener("toggle", () => {
        // Also handle disclosures opened by browser find-in-page or other native actions.
        if (item.open) items.forEach((other) => { if (other !== item) other.open = false; });
      }));
      const observedSizes = new WeakMap();
      const observer = new ResizeObserver((entries) => {
        let changed = false;
        for (const entry of entries) {
          const size = `${entry.contentRect.width}:${entry.target === group ? "" : entry.contentRect.height}`;
          if (observedSizes.get(entry.target) !== size) changed = true;
          observedSizes.set(entry.target, size);
        }
        if (changed) scheduleMeasurement();
      });
      observer.observe(group);
      items.forEach((item) => [...item.children].forEach((child) => observer.observe(child)));
      window.addEventListener("resize", scheduleMeasurement, { passive: true });
      document.fonts?.ready.then(scheduleMeasurement);
      document.fonts?.addEventListener("loadingdone", scheduleMeasurement);
      measureAnswers();
    });

    document.querySelectorAll("input[data-phone-input]").forEach((input) => {
      const prefix = "+7 (";
      const readNumber = (value) => {
        const all = value.replace(/\D/g, "");
        const country = /^\s*\+7/.test(value) || (all.length > 10 && /^[78]/.test(all)) ? 1 : 0;
        return { digits: all.slice(country, country + 10), country };
      };
      const formatNumber = (digits) => prefix + digits.slice(0, 3)
        + (digits.length >= 3 ? ") " + digits.slice(3, 6) : "")
        + (digits.length >= 6 ? "-" + digits.slice(6, 8) : "")
        + (digits.length >= 8 ? "-" + digits.slice(8, 10) : "");

      function render(digits, position = digits.length) {
        input.value = formatNumber(digits);
        if (document.activeElement !== input) return;
        let caret = prefix.length;
        let count = 0;
        while (caret < input.value.length && count < position) {
          if (/\d/.test(input.value[caret])) count += 1;
          caret += 1;
        }
        while (caret < input.value.length && /\D/.test(input.value[caret])) caret += 1;
        input.setSelectionRange(caret, caret);
      }

      function selectedDigits() {
        const countBefore = (position) => input.value.slice(prefix.length, Math.max(prefix.length, position)).replace(/\D/g, "").length;
        return [countBefore(input.selectionStart ?? input.value.length), countBefore(input.selectionEnd ?? input.value.length)];
      }

      function replaceDigits(start, end, inserted) {
        const current = readNumber(input.value).digits;
        const next = (current.slice(0, start) + inserted + current.slice(end)).slice(0, 10);
        render(next, Math.min(start + inserted.length, next.length));
        // Keep ordinary input listeners informed when beforeinput/paste was handled here.
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }

      input.addEventListener("focus", () => {
        if (!readNumber(input.value).digits) render("");
      });
      input.addEventListener("blur", () => {
        if (!readNumber(input.value).digits) input.value = "";
      });
      input.addEventListener("input", (event) => {
        if (event.isComposing) return;
        const { digits, country } = readNumber(input.value);
        const before = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, "").length;
        render(digits, Math.max(0, Math.min(before - country, digits.length)));
        if (!digits && document.activeElement !== input) input.value = "";
      });
      input.addEventListener("beforeinput", (event) => {
        if (!event.cancelable || event.isComposing) return;
        let [start, end] = selectedDigits();
        if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward"
          || (event.inputType.startsWith("delete") && start !== end)) {
          event.preventDefault();
          if (start === end) {
            if (event.inputType === "deleteContentBackward") start = Math.max(0, start - 1);
            else end += 1;
          }
          replaceDigits(start, end, "");
        } else if (event.inputType === "insertText" && event.data !== null) {
          event.preventDefault();
          const entered = event.data.replace(/\D/g, "");
          if (!entered) return;
          if (entered.length >= 10) replaceDigits(0, 10, readNumber(event.data).digits);
          else replaceDigits(start, end, entered);
        }
      });
      input.addEventListener("paste", (event) => {
        if (!event.clipboardData) return;
        event.preventDefault();
        const text = event.clipboardData.getData("text");
        const all = text.replace(/\D/g, "");
        if (!all) return;
        const [start, end] = selectedDigits();
        // A complete pasted number replaces the field even when the caret is in the prefix.
        if (all.length >= 10 || /^\s*\+7/.test(text)) replaceDigits(0, 10, readNumber(text).digits);
        else replaceDigits(start, end, all);
      });
      // Browser-restored/autofilled values may exist before the first focus event.
      if (input.value) render(readNumber(input.value).digits);
    });


    document.querySelectorAll("[data-demo-submit]").forEach((button) => { button.disabled = false; });
    initializeCityPreference(scheduleMobileLayout);
    document.documentElement.dataset.interactionsReady = "true";
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();

/* Owner-facing preview switcher: isolated from the website's interactions. */
(() => {
  const frame = document.querySelector('[data-preview-frame]');
  if (!frame) return;
  const stage = document.querySelector('[data-preview-stage]');
  const wrap = document.querySelector('[data-preview-wrap]');
  const select = document.querySelector('[data-preview-select]');
  const open = document.querySelector('[data-preview-open]');
  const label = document.querySelector('[data-preview-label]');
  const buttons = [...document.querySelectorAll('[data-preview-size]')];
  let width = 390;
  const height = 960;
  const names = {390:'Телефон',768:'Планшет',1440:'Компьютер'};
  function fit() {
    const style = getComputedStyle(stage);
    const available = Math.max(100, stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const scale = Math.min(1, available / width);
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.style.transform = `scale(${scale})`;
    wrap.style.width = `${width * scale}px`;
    wrap.style.height = `${height * scale}px`;
    label.textContent = `${names[width]} · ${width} × ${height} px`;
  }
  buttons.forEach(button => button.addEventListener('click', () => {
    const value = Number(button.dataset.previewSize);
    if (!names[value]) return;
    width = value;
    buttons.forEach(item => item.setAttribute('aria-pressed',String(item === button)));
    fit();
  }));
  select.addEventListener('change', () => {
    const dest = new URL(select.value, document.baseURI);
    if (dest.origin !== location.origin) return;
    frame.src = dest.href;
    open.href = dest.href;
  });
  frame.addEventListener('load', () => {
    try {
      const current = new URL(frame.contentWindow.location.href);
      if (current.origin !== location.origin) return;
      open.href = current.href;
      const option = [...select.options].find(item => {
        const destination = new URL(item.value, document.baseURI);
        return destination.origin === current.origin && destination.pathname === current.pathname;
      });
      if (option) select.value = option.value;
    } catch { /* An explicit link to the production site can leave the preview. */ }
  });
  new ResizeObserver(fit).observe(stage);
  fit();
})();
