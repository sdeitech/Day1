const provider =
  process.env.PROVIDER || (process.env.GROQ_API_KEY ? "groq" : "anthropic");

const { BookingAgent } =
  provider === "groq"
    ? await import("./agent-groq.js")
    : await import("./agent.js");

export { BookingAgent, provider };
