import React, { useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, View, Text, TextInput, TouchableOpacity, FlatList,
  KeyboardAvoidingView, Platform, ActivityIndicator, StyleSheet,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { createSession, sendMessage } from './agentApi';

const QUICK = [
  'Book a general physician tomorrow',
  'Weather in Mohali',
  'Show my appointments',
  'I have skin rash, whom should I see?',
];

export default function App() {
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([
    { id: '0', role: 'bot', text: 'Hi! I can book doctor appointments, check weather, and more. How can I help?' },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const listRef = useRef(null);

  const startSession = async () => {
    try { setSessionId(await createSession()); }
    catch (e) { addMsg('bot', '⚠️ Cannot reach the agent server. Check API_URL in config.js and that the backend is running.'); }
  };
  useEffect(() => { startSession(); }, []);

  const addMsg = (role, text, tools) =>
    setMessages((m) => [...m, { id: String(Date.now() + Math.random()), role, text, tools }]);

  const send = async (text) => {
    const msg = (text ?? input).trim();
    if (!msg || loading) return;
    setInput('');
    addMsg('user', msg);
    setLoading(true);
    try {
      const sid = sessionId ?? (await createSession());
      if (!sessionId) setSessionId(sid);
      const { reply, toolsUsed } = await sendMessage(sid, msg);
      addMsg('bot', reply, toolsUsed);
    } catch (e) {
      addMsg('bot', `⚠️ ${e.message}. Please try again.`);
    } finally {
      setLoading(false);
    }
  };

  const newChat = () => {
    setMessages([{ id: '0', role: 'bot', text: 'New chat started. How can I help?' }]);
    startSession();
  };

  return (
    <View style={s.page}>
    <SafeAreaView style={[s.safe, s.web]}>
      <StatusBar style="light" />
      <View style={s.header}>
        <Text style={s.title}>🩺 Health Assistant</Text>
        <TouchableOpacity onPress={newChat}><Text style={s.newChat}>New chat</Text></TouchableOpacity>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} >
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: 12 }}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => (
            <View style={[s.bubble, item.role === 'user' ? s.user : s.bot]}>
              <Text style={item.role === 'user' ? s.userText : s.botText}>{item.text}</Text>
              {item.tools?.length > 0 && <Text style={s.tools}>🔧 {item.tools.join(', ')}</Text>}
            </View>
          )}
          ListFooterComponent={loading ? <ActivityIndicator style={{ margin: 8 }} /> : null}
        />
        {messages.length <= 1 && (
          <View style={s.quickWrap}>
            {QUICK.map((q) => (
              <TouchableOpacity key={q} style={s.quick} onPress={() => send(q)}>
                <Text style={s.quickText}>{q}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={s.inputRow}>
          <TextInput
            style={s.input}
            value={input}
            onChangeText={setInput}
            placeholder="Type a message…"
            onSubmitEditing={() => send()}
            editable={!loading}
          />
          <TouchableOpacity style={[s.sendBtn, loading && { opacity: 0.5 }]} onPress={() => send()} disabled={loading}>
            <Text style={s.sendText}>Send</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  // Full-window background; the chat column is centred inside it.
  page: { flex: 1, width: '100%', minHeight: '100vh', backgroundColor: '#e6ebf2',
    alignItems: 'center' },
  safe: { flex: 1, backgroundColor: '#f4f6fa' },
  web: { maxWidth: 720, width: '100%', height: '100vh', overflow: 'hidden',
    borderLeftWidth: 1, borderRightWidth: 1, borderColor: '#dde3ec',
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 16 },
  header: { backgroundColor: '#1565c0', padding: 16,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '700' },
  newChat: { color: '#cfe3ff', fontSize: 14 },
  bubble: { maxWidth: '85%', padding: 10, borderRadius: 12, marginVertical: 4 },
  user: { alignSelf: 'flex-end', backgroundColor: '#1565c0' },
  bot: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: 1, borderColor: '#e2e6ee' },
  userText: { color: '#fff', fontSize: 15 },
  botText: { color: '#222', fontSize: 15 },
  tools: { marginTop: 6, fontSize: 11, color: '#888' },
  quickWrap: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 10 },
  quick: { backgroundColor: '#e3edfb', borderRadius: 16, paddingVertical: 6, paddingHorizontal: 12, margin: 4 },
  quickText: { color: '#1565c0', fontSize: 13 },
  inputRow: { flexDirection: 'row', padding: 8, backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#e2e6ee' },
  input: { flex: 1, borderWidth: 1, borderColor: '#d0d5dd', borderRadius: 20, paddingHorizontal: 14, height: 42 },
  sendBtn: { marginLeft: 8, backgroundColor: '#1565c0', borderRadius: 20, paddingHorizontal: 18, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '600' },
});
