import React, { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AnimatePresence, ErrorPanel, PageLoader, motion, staggerContainer } from '../../components/motion';
import { useAuth } from '../../context/AuthContext';
import { REALTIME_EVENT } from '../../context/NotificationContext';
import { useApi } from '../../hooks/useApi';
import { apiMessage, Contact, formatDate, fullName, Message, messageService, relativeTime } from '../../services/emrService';

type ComposeState = { receiverId: string; subject: string; content: string } | null;

export const MessagesPage: React.FC = () => {
  const { user } = useAuth();
  const { data, loading, error, reload, setData } = useApi<{ messages: Message[]; unreadCount: number }>(() => messageService.list(), []);
  const { data: contactsData } = useApi<Contact[]>(() => messageService.contacts(), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeState>(null);
  const [sending, setSending] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  const messages = useMemo(() => data?.messages || [], [data]);
  const contacts = useMemo(() => contactsData || [], [contactsData]);
  const unreadCount = data?.unreadCount || 0;
  const selectedMessage = messages.find((m) => m.id === selectedId) || null;

  // Live inbox: reload when a new message or a read receipt arrives over the stream.
  useEffect(() => {
    const onRealtime = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.type === 'message' || detail?.type === 'messages-read') reload();
    };
    window.addEventListener(REALTIME_EVENT, onRealtime);
    return () => window.removeEventListener(REALTIME_EVENT, onRealtime);
  }, [reload]);

  if (loading) return <PageLoader label="Loading your messages…" />;
  if (error || !data) return <ErrorPanel message={error || 'Inbox unavailable.'} onRetry={reload} />;

  const isIncoming = (m: Message) => m.receiverId === user?.id;

  const handleSelect = (msg: Message) => {
    setSelectedId(msg.id);
    if (isIncoming(msg) && !msg.isRead) {
      setData({
        messages: messages.map((m) => (m.id === msg.id ? { ...m, isRead: true, readAt: new Date().toISOString() } : m)),
        unreadCount: Math.max(0, unreadCount - 1),
      });
      messageService.markRead(msg.id).catch(() => { /* optimistic; refreshed on next load */ });
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await messageService.markAllRead();
      setData({ messages: messages.map((m) => ({ ...m, isRead: true })), unreadCount: 0 });
    } catch { /* leave state, user can retry */ }
  };

  const openCompose = (to?: Contact | Message | null) => {
    setComposeError(null);
    if (to && 'senderId' in to) {
      setCompose({ receiverId: to.senderId, subject: to.subject ? `Re: ${to.subject}` : '', content: '' });
    } else {
      const first = contacts[0];
      setCompose({ receiverId: (to as Contact | null)?.id || first?.id || '', subject: '', content: '' });
    }
  };

  const handleSend = async () => {
    if (!compose) return;
    if (!compose.receiverId) { setComposeError('Choose a recipient.'); return; }
    if (!compose.content.trim()) { setComposeError('Write a message before sending.'); return; }
    setSending(true);
    setComposeError(null);
    try {
      await messageService.send({ receiverId: compose.receiverId, subject: compose.subject.trim() || undefined, content: compose.content.trim() });
      setCompose(null);
      reload();
    } catch (err) {
      setComposeError(apiMessage(err, 'Could not send the message.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Messages</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Communications with your care team
            {unreadCount > 0 && <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">{unreadCount} unread</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button onClick={handleMarkAllRead} className="px-3 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
              Mark all read
            </button>
          )}
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => openCompose(null)}
            disabled={contacts.length === 0}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 shadow-elevation-2 disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            New Message
          </motion.button>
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
              <div className="p-8"><EmptyState icon="💬" title="No messages" description="Messages with your care team will appear here." /></div>
            ) : (
              <motion.div variants={staggerContainer} initial="hidden" animate="show">
                {messages.map((msg) => {
                  const incoming = isIncoming(msg);
                  const isUnread = incoming && !msg.isRead;
                  const isSelected = selectedId === msg.id;
                  const other = incoming ? msg.sender : msg.receiver;
                  return (
                    <motion.button
                      key={msg.id}
                      variants={{ hidden: { opacity: 0, x: -10 }, show: { opacity: 1, x: 0 } }}
                      onClick={() => handleSelect(msg)}
                      className={`w-full flex items-start gap-3 p-4 text-left transition-colors duration-200 border-l-2 ${isSelected ? 'bg-blue-50 dark:bg-blue-950/20 border-l-blue-500' : isUnread ? 'bg-blue-50/50 dark:bg-blue-950/10 hover:bg-blue-50 dark:hover:bg-blue-950/20 border-l-transparent' : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/50 border-l-transparent'}`}
                    >
                      <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-lg flex-shrink-0">{incoming ? '👨‍⚕️' : '📤'}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <p className={`text-sm truncate ${isUnread ? 'font-bold text-neutral-900 dark:text-white' : 'font-semibold text-neutral-700 dark:text-neutral-300'}`}>
                            {incoming ? fullName(other, 'Care team') : `You → ${fullName(other, 'Recipient')}`}
                          </p>
                          <span className="text-[10px] text-neutral-400 flex-shrink-0 ml-2">{relativeTime(msg.createdAt)}</span>
                        </div>
                        <p className={`text-xs truncate ${isUnread ? 'font-semibold text-neutral-700 dark:text-neutral-200' : 'text-neutral-600 dark:text-neutral-400'}`}>{msg.subject || '(No subject)'}</p>
                        <p className="text-[11px] text-neutral-400 dark:text-neutral-500 truncate mt-0.5">{msg.content}</p>
                      </div>
                      {isUnread && <div className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0 mt-1.5" />}
                    </motion.button>
                  );
                })}
              </motion.div>
            )}
          </div>
        </div>

        {/* Message detail */}
        <div className="lg:col-span-3 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden flex flex-col">
          <AnimatePresence mode="wait">
            {selectedMessage ? (
              <motion.div key={selectedMessage.id} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.22 }} className="flex-1 flex flex-col min-h-0">
                <div className="p-5 border-b border-neutral-100 dark:border-neutral-800">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-xl flex-shrink-0">{isIncoming(selectedMessage) ? '👨‍⚕️' : '📤'}</div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold text-neutral-900 dark:text-white">{selectedMessage.subject || '(No subject)'}</h3>
                      <p className="text-sm text-neutral-500 dark:text-neutral-400">
                        {isIncoming(selectedMessage) ? `From: ${fullName(selectedMessage.sender, 'Care team')}` : `To: ${fullName(selectedMessage.receiver, 'Recipient')}`}
                      </p>
                      <p className="text-xs text-neutral-400 mt-0.5">{formatDate(selectedMessage.createdAt)} · {relativeTime(selectedMessage.createdAt)}</p>
                    </div>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-5">
                  {selectedMessage.content.split('\n').map((line, i) => (
                    <p key={i} className={`text-sm text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap ${line === '' ? 'mb-3' : 'mb-1'}`}>{line || '\u00A0'}</p>
                  ))}
                </div>
                <div className="p-4 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-800/30 flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-xs text-neutral-400">For urgent matters, please call the clinic directly.</p>
                  {isIncoming(selectedMessage) && (
                    <button onClick={() => openCompose(selectedMessage)} className="px-3 py-1.5 rounded-xl text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors">
                      Reply
                    </button>
                  )}
                </div>
              </motion.div>
            ) : (
              <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex-1 flex items-center justify-center">
                <EmptyState icon="💬" title="Select a message" description="Choose a message from the list to read it." />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Compose flyout */}
      <AnimatePresence>
        {compose && (
          <>
            <motion.div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] z-40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => !sending && setCompose(null)} />
            <motion.aside
              className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-white dark:bg-neutral-900 border-l border-neutral-100 dark:border-neutral-800 shadow-elevation-4 z-50 flex flex-col"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            >
              <div className="h-1.5 bg-gradient-to-r from-blue-500 to-cyan-400" />
              <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                <h3 className="font-bold text-neutral-900 dark:text-white">New Message</h3>
                <button onClick={() => setCompose(null)} disabled={sending} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
              <div className="p-5 space-y-4 flex-1 overflow-y-auto">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Recipient</label>
                  <select
                    value={compose.receiverId}
                    onChange={(e) => setCompose({ ...compose, receiverId: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>{fullName(c)} — {c.role.toLowerCase()}{c.doctorProfile?.specialization ? ` (${c.doctorProfile.specialization})` : ''}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Subject</label>
                  <input
                    value={compose.subject}
                    onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
                    placeholder="What is this about?"
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Message</label>
                  <textarea
                    value={compose.content}
                    onChange={(e) => setCompose({ ...compose, content: e.target.value })}
                    rows={7}
                    placeholder="Write your message…"
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
                  />
                </div>
                {composeError && <p className="text-xs text-error-600 dark:text-error-400">{composeError}</p>}
              </div>
              <div className="p-5 border-t border-neutral-100 dark:border-neutral-800 flex gap-3">
                <button onClick={() => setCompose(null)} disabled={sending} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Cancel</button>
                <button onClick={handleSend} disabled={sending} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-60 transition-all">
                  {sending ? 'Sending…' : 'Send Message'}
                </button>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};
