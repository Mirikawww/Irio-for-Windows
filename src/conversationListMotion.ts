const timing = { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

// Capture visual positions before React changes the order, including any unfinished motion.
export function captureConversationList(list: HTMLElement | null) {
  if (!list || !list.closest('[data-motion="full"]')) return;
  const rows = () => Array.from(list.querySelectorAll<HTMLButtonElement>("button"));
  const before = new Map(rows().map((row) => [row, {
    top: row.getBoundingClientRect().top,
    title: row.textContent,
  }]));

  return () => {
    const current = rows();
    const bounds = list.getBoundingClientRect();
    for (const row of current) {
      for (const animation of row.getAnimations()) {
        if (animation.id === "conversation-move") animation.cancel();
      }
    }
    const positions = current.map((row) => ({ row, rect: row.getBoundingClientRect() }));
    for (const { row, rect } of positions) {
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
      const old = before.get(row);
      if (!old) {
        row.animate([{ opacity: 0, translate: "0 -10px" }, { opacity: 1, translate: "0 0" }],
          { ...timing, id: "conversation-move" });
        continue;
      }
      const offset = Math.max(-bounds.height, Math.min(bounds.height, old.top - rect.top));
      if (Math.abs(offset) >= 1) {
        row.animate([{ translate: "0 " + offset + "px" }, { translate: "0 0" }],
          { ...timing, id: "conversation-move" });
      }
      if (old.title !== row.textContent) {
        row.lastElementChild?.animate([{ opacity: 0, translate: "0 5px" }, { opacity: 1, translate: "0 0" }],
          { ...timing, duration: 200 });
      }
    }

    // The empty conversation is already gone. Only its non-interactive label fades out.
    for (const [row, old] of before) {
      if (row.isConnected || old.top < bounds.top || old.top >= bounds.bottom) continue;
      const label = document.createElement("div");
      label.className = "settings-entry conversation-exit";
      label.setAttribute("aria-hidden", "true");
      label.textContent = old.title;
      label.style.top = old.top - bounds.top + list.scrollTop + "px";
      list.append(label);
      const exit = label.animate([{ opacity: 1 }, { opacity: 0, translate: "0 -8px" }],
        { duration: 140, easing: "ease-out" });
      exit.finished.finally(() => label.remove()).catch(() => {});
    }
  };
}

const activeMoves = new WeakMap<HTMLElement, Animation>();

// A row is remounted when it changes groups. Track it by ID across both scrollports.
export function moveConversation(root: HTMLElement | null, id: string, commit: () => void) {
  if (!root) return commit();
  const rows = () => Array.from(root.querySelectorAll<HTMLElement>("[data-chat-id]"));
  const groups = () => Array.from(root.querySelectorAll<HTMLElement>(".conversation-group"));
  const animated = root.closest('[data-motion="full"]');
  const before = new Map<string, DOMRect>();
  const groupTops = new Map<HTMLElement, number>();
  if (animated) {
    for (const group of groups()) groupTops.set(group, group.getBoundingClientRect().top);
    for (const row of rows()) {
      if (!row.closest("[inert]")) before.set(row.dataset.chatId!, row.getBoundingClientRect());
    }
    for (const animation of root.getAnimations({ subtree: true })) {
      if (animation.id === "pin-move" || animation.id === "conversation-move") animation.cancel();
    }
  }

  // Measure the final layout even when the destination section was folded.
  activeMoves.delete(root);
  root.dataset.movingChat = id;
  try {
    commit();
    const current = rows();
    const target = current.find(row => row.dataset.chatId === id);
    target?.scrollIntoView({ block: "nearest" });
    const from = before.get(id);
    if (!target || !from) return;
    const to = target.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    const distance = Math.abs(from.top - to.top);
    const options = {
      id: "pin-move",
      duration: Math.min(360, 210 + distance * 0.45),
      easing: "cubic-bezier(0.32, 0, 0.16, 1)",
    };
    const offsets = new Map<HTMLElement, number>();
    const shifts: [HTMLElement, number][] = [];
    for (const group of groups()) {
      const top = group.getBoundingClientRect().top;
      const offset = (groupTops.get(group) ?? top) - top;
      offsets.set(group, offset);
      shifts.push([group, offset]);
    }
    for (const row of current) {
      const old = before.get(row.dataset.chatId!);
      if (!old || row === target) continue;
      const rect = row.getBoundingClientRect();
      if (rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
      const parentShift = offsets.get(row.closest<HTMLElement>(".conversation-group")!) ?? 0;
      shifts.push([row, old.top - rect.top - parentShift]);
    }
    for (const [element, offset] of shifts) {
      if (Math.abs(offset) >= 1) element.animate([{ translate: "0 " + offset + "px" }, { translate: "0 0" }], options);
    }

    const ghost = target.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("data-chat-id");
    ghost.removeAttribute("data-menu-open");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    ghost.className = "settings-entry moving-conversation";
    Object.assign(ghost.style, { top: to.top - bounds.top + "px", left: to.left - bounds.left + "px", width: to.width + "px" });
    root.append(ghost);
    target.animate([{ opacity: 0 }, { opacity: 0 }], options);
    const flight = ghost.animate([
      { translate: (from.left - to.left) + "px " + (from.top - to.top) + "px" },
      { translate: "0 0" },
    ], options);
    activeMoves.set(root, flight);
    const finish = () => {
      ghost.remove();
      if (activeMoves.get(root) !== flight) return;
      activeMoves.delete(root);
      delete root.dataset.movingChat;
    };
    flight.finished.then(finish, finish);
  } finally {
    if (!activeMoves.has(root)) delete root.dataset.movingChat;
  }
}
