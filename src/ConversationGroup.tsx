import { useRef, useState, type MouseEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ChevronDown } from "lucide-react";
import { SettingsEntry } from "./components";
import type { Conversation } from "./conversations";
import type { Language } from "./appearance";

export const conversationActions = {
  zh: {
    remove: "删除对话", confirm: "删除", cancel: "取消",
    deleteMessage: (name: string) => `确定删除「${name}」？此操作无法撤销。`,
    deleteError: "无法删除对话，请重试",
  },
  en: {
    remove: "Delete conversation", confirm: "Delete", cancel: "Cancel",
    deleteMessage: (name: string) => `Delete “${name}”? This cannot be undone.`,
    deleteError: "Could not delete the conversation. Try again.",
  },
};

export function ConversationGroup({ title, untitled, language, chats, currentId, expanded, listRef,
  onToggle, onOpen, onDelete }: {
  title: string; untitled: string; language: Language; chats: Conversation[];
  currentId: string; expanded: boolean; listRef: RefObject<HTMLElement | null>;
  onToggle: () => void; onOpen: (chat: Conversation) => void;
  onDelete: (chat: Conversation) => void;
}) {
  const id = "conversation-list";
  const copy = conversationActions[language];
  const menu = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<string>();
  const selected = chats.find(chat => chat.id === target);

  function showMenu(event: MouseEvent<HTMLButtonElement>, chat: Conversation) {
    event.preventDefault();
    const element = menu.current;
    if (!element) return;
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    const x = keyboard ? rect.left : event.clientX;
    const y = keyboard ? rect.bottom : event.clientY;
    button.focus({ preventScroll: true });
    flushSync(() => setTarget(chat.id));
    element.showPopover();
    element.style.left = Math.max(6, Math.min(x, window.innerWidth - element.offsetWidth - 6)) + "px";
    element.style.top = Math.max(6, Math.min(y, window.innerHeight - element.offsetHeight - 6)) + "px";
    element.querySelector("button")?.focus({ preventScroll: true });
  }

  return (
    <section className="conversation-group" data-expanded={expanded}>
      <h2 className="conversation-heading">
        <button type="button" className="settings-entry" aria-expanded={expanded} aria-controls={id} onClick={onToggle}>
          {title}
          <ChevronDown className="conversation-chevron" size={14} aria-hidden="true" />
        </button>
      </h2>
      <nav id={id} className="conversation-list" data-tauri-drag-region ref={listRef} aria-label={title} inert={!expanded}>
        {chats.map(chat => (
          <SettingsEntry key={chat.id} leading={null} aria-current={chat.id === currentId ? "page" : undefined}
            aria-haspopup="menu" data-menu-open={target === chat.id || undefined}
            onContextMenu={event => showMenu(event, chat)} onClick={() => onOpen(chat)}>
            {chat.title || untitled}
          </SettingsEntry>
        ))}
      </nav>
      <div ref={menu} className="provider-more-menu conversation-menu" popover="auto" role="menu"
        aria-label={selected?.title || untitled}
        onToggle={event => { if (!event.currentTarget.matches(":popover-open")) setTarget(undefined); }}
        >
        <button type="button" role="menuitem" className="settings-entry" onClick={() => {
          menu.current?.hidePopover();
          if (selected) onDelete(selected);
        }}>{copy.confirm}</button>
      </div>
    </section>
  );
}
