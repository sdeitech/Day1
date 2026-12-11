// An expected failure a tool can report. The code and message go back to the model as data.
export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.publicMessage = message;
  }
}
