import React, { useEffect, useMemo, useState } from 'react';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatePresence,
  ErrorPanel,
  Flyout,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { useAuth } from '../../context/AuthContext';
import { REALTIME_EVENT } from '../../context/NotificationContext';
import {
  messageService,
  apiMessage,
  fullName,
  relativeTime,
  Contact,
  Message,
} from '../../services/emrService';

interface MessagesBundle {
  messages: Message[];
  unreadCount: number;
  contacts: Contact[];
}

const initials = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() || '?';

const fieldClass =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all';

export const DoctorMessagesPage: React.FC = () => {
  const { user } = useAuth();
  const myId = user?.id;
  const { toasts, success, error: toastError, removeToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [replying, setReplying] = useState(false);
  const [showCompose, setShowCompose] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeContent, setComposeContent] = useState('');
  const [sending, setSending] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const { data, loading, error, reload, setData } = useApi<MessagesBundle>(async () => {
    const [inbox, contacts] = await Promise.all([messageService.list(), messageService.contacts()]);
    return { messages: inbox.messages || [], unreadCount: inbox.unreadCount || 0, contacts: contacts || [] };
  }, []);

  const messages = useMemo(
    () =>
      [...(data?.messages || [])].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    [data?.messages]
  );

  // Live inbox: reload when a new message or a read receipt arrives over the stream.
  useEffect(() => {
    const onRealtime = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.type === 'message' || detail?.type === 'messages-read') reload();
    };
    window.addEventListener(REALTIME_EVENT, onRealtime);
    return () => window.removeEventListener(REALTIME_EVENT, onRealtime);
  }, [reload]);

  if (loading) return <PageLoader label="Loading messages…" />;
  if (error || !data) return <ErrorPanel message={error || 'Messages unavailable.'} onRetry={reload} />;

  const unreadCount = data.unreadCount;
  const contacts = [...data.contacts].sort((a, b) => (a.role === 'PATIENT' ? -1 : 0) - (b.role === 'PATIENT' ? -1 : 0));

  const isIncoming = (m: Message) => m.senderId !== myId;
  const isUnread = (m: Message) => !m.isRead && m.receiverId === myId;
  const counterpart = (m: Message) => (m.senderId === myId ? m.receiver : m.sender);
  const counterpartName = (m: Message) => fullName(counterpart(m), 'Unknown');
  const subjectOf = (m: Message) => m.subject?.trim() || '(No subject)';

  const selected = selectedId ? messages.find((m) => m.id === selectedId) || null : null;

  const handleSelect = async (msg: Message) => {
    setSelectedId(msg.id);
    setReply('');
    if (isUnread(msg)) {
      setData((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) => (m.id === msg.id ? { ...m, isRead: true } : m)),
              unreadCount: Math.max(0, prev.unreadCount - 1),
            }
          : prev
      );
      try {
        await messageService.markRead(msg.id);
        await reload();
      } catch (err) {
        toastError(apiMessage(err, 'Failed to mark message as read.'));
      }
    }
  };

  const handleReply = async () => {
    if (!reply.trim() || !selected) return;
    const target = counterpart(selected);
    if (!target?.id) {
      toastError('Unable to determine the recipient of this message.');
      return;
    }
    setReplying(true);
    try {
      await messageService.send({
        receiverId: target.id,
        subject: selected.subject ? `Re: ${selected.subject}` : 'Reply',
        content: reply.trim(),
      });
      setReply('');
      success(`Reply sent to ${counterpartName(selected)}.`);
      await reload();
    } catch (err) {
      toastError(apiMessage(err, 'Failed to send reply.'));
    } finally {
      setReplying(false);
    }
  };

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    try {
      await messageService.markAllRead();
      success('All messages marked as read.');
      await reload();
    } catch (err) {
      toastError(apiMessage(err, 'Failed to mark messages as read.'));
    } finally {
      setMarkingAll(false);
    }
  };

  const closeCompose = () => {
    if (sending) return;
    setShowCompose(false);
  };

  const handleCompose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo || !composeContent.trim()) return;
    setSending(true);
    try {
      await messageService.send({
        receiverId: composeTo,
        subject: composeSubject.trim() || undefined,
        content: composeContent.trim(),
      });
      success('Message sent!');
      setComposeTo('');
      setComposeSubject('');
      setComposeContent('');
      setShowCompose(false);
      await reload();
    } catch (err) {
      toastError(apiMessage(err, 'Failed to send message.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Messages</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
              Patient communications
              {unreadCount > 0 && (
                <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                  {unreadCount} unread
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/20 hover:bg-purple-100 dark:hover:bg-purple-950/40 transition-all disabled:opacity-50"
              >
                {markingAll ? 'Marking...' : 'Mark all read'}
              </button>
            )}
            <button
              onClick={() => setShowCompose(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.03]"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
              New Message
            </button>
          </div>
        </div>

        <div className="grid lg:grid-cols-5 gap-4 h-[calc(100vh-280px)] min-h-[400px]">
          {/* Message list */}
          <div className="lg:col-span-2 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-neutral-100 dark:border-neutral-800">
              <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">Inbox ({messages.length})</p>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-neutral-50 dark:divide-neutral-800">
              {messages.length === 0 ? (
                <div className="p-8">
                  <EmptyState icon="💬" title="No messages yet" description="Messages from patients and colleagues will appear here." />
                </div>
              ) : (
                messages.map((msg) => {
                  const isSelected = selectedId === msg.id;
                  const unread = isUnread(msg);
                  const senderName = isIncoming(msg) ? fullName(msg.sender, 'Unknown') : counterpartName(msg);
                  return (
                    <button
                      key={msg.id}
                      onClick={() => void handleSelect(msg)}
                      className={`w-full flex items-start gap-3 p-4 text-left transition-all ${isSelected ? 'bg-purple-50 dark:bg-purple-950/20' : unread ? 'bg-purple-50/50 dark:bg-purple-950/10 hover:bg-purple-50 dark:hover:bg-purple-950/20' : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/50'}`}
                    >
                      <div className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center font-bold text-purple-600 dark:text-purple-400 text-xs flex-shrink-0">
                        {initials(senderName)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <p className={`text-sm truncate ${unread ? 'font-bold text-neutral-900 dark:text-white' : 'font-semibold text-neutral-700 dark:text-neutral-300'}`}>
                            {senderName}
                            {!isIncoming(msg) && <span className="ml-1 text-[10px] font-medium text-neutral-400">(sent)</span>}
                          </p>
                          <span className="text-[10px] text-neutral-400 flex-shrink-0 ml-2">{relativeTime(msg.createdAt)}</span>
                        </div>
                        <p className={`text-xs truncate ${unread ? 'font-semibold text-neutral-700 dark:text-neutral-200' : 'text-neutral-600 dark:text-neutral-400'}`}>
                          {subjectOf(msg)}
                        </p>
                        <p className="text-[11px] text-neutral-400 truncate mt-0.5">{msg.content}</p>
                      </div>
                      {unread && <div className="w-2 h-2 rounded-full bg-purple-500 flex-shrink-0 mt-1.5" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Message detail */}
          <div className="lg:col-span-3 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden flex flex-col">
            <AnimatePresence mode="wait">
              {selected ? (
                <motion.div
                  key={selected.id}
                  variants={fadeUp}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                  className="flex-1 flex flex-col min-h-0"
                >
                  <div className="p-5 border-b border-neutral-100 dark:border-neutral-800">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center font-bold text-purple-600 dark:text-purple-400 flex-shrink-0">
                        {initials(counterpartName(selected))}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-neutral-900 dark:text-white">{subjectOf(selected)}</h3>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400">
                          {isIncoming(selected) ? 'From' : 'To'}: {counterpartName(selected)}
                        </p>
                        <p className="text-xs text-neutral-400 mt-0.5">
                          {new Date(selected.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · {relativeTime(selected.createdAt)}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-5">
                    <p className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-wrap">{selected.content}</p>
                  </div>
                  <div className="p-4 border-t border-neutral-100 dark:border-neutral-800">
                    <div className="flex gap-2">
                      <textarea
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                        rows={2}
                        placeholder="Type your reply..."
                        className={`${fieldClass} flex-1 resize-none`}
                      />
                      <button
                        onClick={handleReply}
                        disabled={!reply.trim() || replying}
                        className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 disabled:opacity-50 transition-all self-end"
                      >
                        {replying ? '...' : 'Send'}
                      </button>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="empty"
                  variants={fadeUp}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                  className="flex-1 flex items-center justify-center p-8"
                >
                  <EmptyState icon="💬" title="Select a message" description="Choose a message from the list to read it." />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Compose flyout */}
        <Flyout open={showCompose} onClose={closeCompose} title="New Message" subtitle="Send a secure message to a patient or colleague">
          <form onSubmit={handleCompose} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">To (Patient) *</label>
              <select
                required
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                className={fieldClass}
              >
                <option value="">Select recipient...</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {fullName(c)} · {c.role.toLowerCase()}
                  </option>
                ))}
              </select>
              {contacts.length === 0 && (
                <p className="text-xs text-neutral-400 mt-1.5">No contacts are available to message yet.</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Subject *</label>
              <input
                required
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Message subject"
                className={fieldClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Message *</label>
              <textarea
                required
                value={composeContent}
                onChange={(e) => setComposeContent(e.target.value)}
                rows={6}
                placeholder="Write your message..."
                className={`${fieldClass} resize-none`}
              />
            </div>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={closeCompose}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending || !composeTo || !composeContent.trim()}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 disabled:opacity-60 transition-all"
              >
                {sending ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        </Flyout>

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
