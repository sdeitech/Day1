# 06 – Voice Agent Plan (next phase – not yet implemented)

Voice is intentionally deferred until the text workflows are validated with real business APIs. The engine is already
channel-agnostic: `Conversation.Channel`, `IAgentOrchestrator.HandleMessageAsync(..., IChatEventSink)` and deterministic
text confirmation ("yes"/"no") work unchanged for speech.

## Proposed design
```
Phone (PSTN) → Telephony provider (Twilio Media Streams or Azure Communication Services Call Automation)
  → VoiceGateway (Agent.API, WebSocket) → IVoiceChannelAdapter
      → streaming STT  → text turn → IAgentOrchestrator (same tools, workflows, permissions, confirmations)
      → streaming TTS  ← response text (deltas)
```
- **Option A (cascaded)**: ACS/Twilio audio → Azure AI Speech (STT/TTS) or Deepgram/ElevenLabs → orchestrator. Most control; tool calls stay in our engine. Recommended for healthcare (BAA-capable vendors).
- **Option B (speech-to-speech)**: OpenAI/Azure OpenAI Realtime API with our tools exposed through a thin bridge that forwards every function call to `IToolExecutor`. Lower latency; must ensure the Realtime session never bypasses the executor.

## Requirements mapping
Barge-in/interruption (cancel TTS on VAD speech start), silence detection and re-prompting, noise suppression (provider-side), spoken read-back of the confirmation summary followed by explicit "yes", AI disclosure at call start, recording consent prompt where required, warm transfer to a human (ACS `TransferCallToParticipant` / Twilio `<Dial>`) wired to `IHumanHandoverService`, configurable languages per agent (`SupportedLanguages`).

## Decisions needed
Telephony provider and phone numbers; STT/TTS vendor (BAA availability); recording policy; transfer targets and business hours.
