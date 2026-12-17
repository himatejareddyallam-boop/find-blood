import React, { ComponentRef, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../ThemeContext';
import { REQUEST_STATUS_LABELS } from '../core/blood';
import { BloodRequest, RelayMessage } from '../core/types';
import { RADIUS } from '../theme';

interface ChatSectionProps {
  anonymousId: string;
  requests: BloodRequest[];
  messagesByReq: Record<string, RelayMessage[]>;
  selectedRequestId: string | null;
  onSelectRequest: (requestId: string | null) => void;
  onSendMessage: (requestId: string, text: string) => Promise<void>;
  onReportRequest?: (requestId: string) => void;
}

const QUICK_REPLIES = [
  "I'm 10 mins away",
  'Reached the meeting point',
  'Ready with handoff code',
];

export const ChatSection: React.FC<ChatSectionProps> = ({
  anonymousId,
  requests,
  messagesByReq,
  selectedRequestId,
  onSelectRequest,
  onSendMessage,
  onReportRequest,
}) => {
  const { colors } = useTheme();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  // Conversations where an anonymous donor has accepted (active or recently completed)
  const threads = requests.filter(
    (r) =>
      (r.requesterAnonId === anonymousId || r.acceptedByAnonId === anonymousId) &&
      r.acceptedByAnonId !== null
  );

  const activeThread =
    threads.find((t) => t.id === selectedRequestId) ||
    (threads.length === 1 ? threads[0] : null);

  const messages = activeThread ? messagesByReq[activeThread.id] || [] : [];

  useEffect(() => {
    if (activeThread) {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }, [activeThread?.id, messages.length]);

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? draft).trim();
    if (!activeThread || !text || sending) return;
    setSending(true);
    try {
      await onSendMessage(activeThread.id, text);
      if (!textOverride) setDraft('');
    } finally {
      setSending(false);
    }
  };

  if (threads.length === 0) {
    return (
      <View
        style={[
          styles.emptyCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.emptyTitle, { color: colors.text }]}>
          No Anonymous Chats Yet
        </Text>
        <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
          When a donor accepts a request (`Donor on the way`), an anonymous
          donor–requester chat thread opens here automatically.
        </Text>
      </View>
    );
  }

  if (!activeThread) {
    return (
      <View style={styles.listWrap}>
        <Text style={[styles.sectionTitle, { color: colors.slate }]}>
          Active Anonymous Threads ({threads.length})
        </Text>
        {threads.map((t) => {
          const threadMsgs = messagesByReq[t.id] || [];
          const lastMsg = threadMsgs[threadMsgs.length - 1];
          const myRole = t.requesterAnonId === anonymousId ? 'Requester' : 'Donor';
          return (
            <Pressable
              key={t.id}
              onPress={() => onSelectRequest(t.id)}
              style={[
                styles.threadCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={[styles.badge, { backgroundColor: colors.crimsonSoft, borderColor: colors.crimsonBorder }]}>
                <Text style={[styles.badgeText, { color: colors.crimson }]}>
                  {t.bloodGroup}
                </Text>
              </View>
              <View style={styles.threadBody}>
                <Text style={[styles.threadTitle, { color: colors.text }]}>
                  {t.hospitalLandmark}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.threadSub, { color: colors.textSecondary }]}
                >
                  {lastMsg
                    ? `${lastMsg.senderRole}: ${lastMsg.text}`
                    : `Tap to chat as ${myRole} · Code ${t.handoffCode}`}
                </Text>
              </View>
              <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  const myRole =
    activeThread.requesterAnonId === anonymousId ? 'REQUESTER' : 'DONOR';
  const isClosed =
    activeThread.status === 'GOT_THE_BLOOD' ||
    activeThread.status === 'DIDNT_GET_IT';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[
        styles.chatContainer,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {/* Thread Header */}
      <View style={[styles.chatHeader, { borderBottomColor: colors.border }]}>
        {threads.length > 1 && (
          <Pressable
            onPress={() => onSelectRequest(null)}
            style={[styles.backBtn, { backgroundColor: colors.surfaceMuted }]}
          >
            <Text style={[styles.backText, { color: colors.text }]}>‹ All</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={[styles.chatTitle, { color: colors.text }]}>
            {activeThread.bloodGroup} · {activeThread.hospitalLandmark}
          </Text>
          <Text style={[styles.chatSub, { color: colors.textSecondary }]}>
            Code {activeThread.handoffCode} · {REQUEST_STATUS_LABELS[activeThread.status]} · You: {myRole}
          </Text>
        </View>
        {onReportRequest ? (
          <Pressable
            onPress={() => onReportRequest(activeThread.id)}
            style={[styles.backBtn, { backgroundColor: colors.crimsonSoft }]}
          >
            <Text style={[styles.backText, { color: colors.crimson }]}>
              Report
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View
        style={[
          styles.safetyStrip,
          { backgroundColor: colors.surfaceMuted, borderBottomColor: colors.border },
        ]}
      >
        <Text style={[styles.safetyText, { color: colors.textSecondary }]}>
          Meet only at a licensed hospital or blood bank. Paid donation is prohibited.
        </Text>
      </View>

      {/* Messages List */}
      <ScrollView
        ref={scrollRef}
        style={styles.messagesScroll}
        contentContainerStyle={styles.messagesContent}
      >
        {messages.length === 0 ? (
          <Text style={[styles.emptyThread, { color: colors.textSecondary }]}>
            Start coordinating anonymously. No phone numbers or personal
            identities are shared.
          </Text>
        ) : (
          messages.map((m) => {
            const isMine = m.senderRole === myRole;
            const time = new Date(m.sentAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <View
                key={m.id}
                style={[
                  styles.bubbleWrap,
                  isMine ? styles.alignRight : styles.alignLeft,
                ]}
              >
                <View
                  style={[
                    styles.bubble,
                    isMine
                      ? { backgroundColor: colors.crimson }
                      : {
                          backgroundColor: colors.surfaceMuted,
                          borderColor: colors.border,
                          borderWidth: 1,
                        },
                  ]}
                >
                  <Text
                    style={[
                      styles.bubbleRole,
                      { color: isMine ? 'rgba(255,255,255,0.8)' : colors.crimson },
                    ]}
                  >
                    {isMine ? 'YOU' : m.senderRole} · {time}
                  </Text>
                  <Text
                    style={[
                      styles.bubbleText,
                      { color: isMine ? '#FFFFFF' : colors.text },
                    ]}
                  >
                    {m.text}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Quick Replies + Input */}
      {!isClosed ? (
        <View style={[styles.composerWrap, { borderTopColor: colors.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickRow}
          >
            {QUICK_REPLIES.map((qr) => (
              <Pressable
                key={qr}
                onPress={() => handleSend(qr)}
                style={[
                  styles.quickChip,
                  {
                    backgroundColor: colors.surfaceMuted,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.quickText, { color: colors.slate }]}>
                  {qr}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={styles.inputRow}>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.bg,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="Message anonymously..."
              placeholderTextColor={colors.textMuted}
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={() => handleSend()}
              returnKeyType="send"
            />
            <Pressable
              onPress={() => handleSend()}
              disabled={sending || !draft.trim()}
              style={[
                styles.sendBtn,
                {
                  backgroundColor: colors.crimson,
                  opacity: sending || !draft.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Text style={styles.sendText}>Send</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={[styles.closedBar, { borderTopColor: colors.border }]}>
          <Text style={[styles.closedText, { color: colors.textMuted }]}>
            Thread closed ({REQUEST_STATUS_LABELS[activeThread.status]})
          </Text>
        </View>
      )}
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  emptyCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  listWrap: { gap: 10 },
  sectionTitle: { fontSize: 12, fontWeight: '600', marginBottom: 4 },
  threadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: 14,
  },
  badge: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  badgeText: { fontSize: 14, fontWeight: '700' },
  threadBody: { flex: 1 },
  threadTitle: { fontSize: 14, fontWeight: '600' },
  threadSub: { fontSize: 12, marginTop: 2 },
  chevron: { fontSize: 22, marginLeft: 8 },
  chatContainer: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
    minHeight: 420,
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  backText: { fontSize: 12, fontWeight: '600' },
  chatTitle: { fontSize: 14, fontWeight: '700' },
  chatSub: { fontSize: 11, marginTop: 2 },
  messagesScroll: { maxHeight: 280 },
  messagesContent: { padding: 12, gap: 8 },
  emptyThread: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 32,
    lineHeight: 18,
  },
  bubbleWrap: { flexDirection: 'row' },
  alignRight: { justifyContent: 'flex-end' },
  alignLeft: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '82%',
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  bubbleRole: { fontSize: 10, fontWeight: '700', marginBottom: 2 },
  bubbleText: { fontSize: 13, lineHeight: 18 },
  composerWrap: {
    borderTopWidth: 1,
    padding: 10,
    gap: 8,
  },
  quickRow: { gap: 6 },
  quickChip: {
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  quickText: { fontSize: 11, fontWeight: '500' },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  sendBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.sm,
  },
  sendText: { color: '#FFF', fontSize: 13, fontWeight: '600' },
  closedBar: { borderTopWidth: 1, padding: 12, alignItems: 'center' },
  closedText: { fontSize: 12 },
  safetyStrip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  safetyText: {
    fontSize: 11,
    textAlign: 'center',
  },
});
