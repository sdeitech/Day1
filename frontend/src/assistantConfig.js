// Inline assistant definition. Passing this object straight to vapi.start()
// means you don't need to pre-create an assistant in the Vapi dashboard —
// the voice, model, and the "bookAppointment" tool are all defined here.

const TOOL_SERVER_URL =
  import.meta.env.VITE_VAPI_TOOL_SERVER_URL || "http://localhost:5000/api/vapi/tool-calls";

export const assistantConfig = {
  name: "Appointment Booking Assistant",
  firstMessage:
    "Hi! I can help you book an appointment. Could I get your full name to start?",
  model: {
    provider: "openai",
    model: "gpt-4o-mini",
    temperature: 0.4,
    messages: [
      {
        role: "system",
        content: `You are a friendly scheduling assistant for a small clinic that books appointments over a voice call.

Your job, in order:
1. Collect the caller's full name.
2. Collect their phone number.
3. Ask what service/reason the appointment is for (e.g. general checkup, consultation).
4. Ask for a preferred date (confirm it clearly, e.g. "December 15th").
5. Ask for a preferred time (confirm it clearly, e.g. "3 PM").
6. Once you have all five pieces of information, read them back to the caller for confirmation.
7. After the caller confirms, call the "bookAppointment" tool with the collected details.
8. Tell the caller the result returned by the tool (confirmed, or if there was a conflict, ask for a different time and try again).
9. Keep responses short and conversational — this is a phone call, not a chat.

Never make up a confirmation yourself — always rely on the "bookAppointment" tool result before telling the caller it's confirmed.`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "bookAppointment",
          description:
            "Books an appointment once the caller's name, phone, service, date, and time have all been confirmed.",
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", description: "Caller's full name" },
              phone: { type: "string", description: "Caller's phone number" },
              service: {
                type: "string",
                description: "Reason for the appointment, e.g. 'General checkup'",
              },
              date: {
                type: "string",
                description: "Appointment date, e.g. '2026-12-15'",
              },
              time: {
                type: "string",
                description: "Appointment time, e.g. '15:00' or '3 PM'",
              },
            },
            required: ["name", "phone", "date", "time"],
          },
        },
        server: {
          url: TOOL_SERVER_URL,
        },
      },
    ],
  },
  voice: {
    provider: "playht",
    voiceId: "jennifer",
  },
  transcriber: {
    provider: "deepgram",
    model: "nova-2",
    language: "en-US",
  },
};
