import { isValidElement, useState, type ReactElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import type { ChatResponse } from "@/lib/api";

export interface Message {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  usage?: ChatResponse["usage"];
}

function CodeBlock({ className, children }: { className?: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = String(children ?? "").replace(/\n$/, "");
  const language = className?.match(/language-([^\s]+)/)?.[1] ?? "code";

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{language}</span>
        <button type="button" onClick={copyCode}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

export function MessageBubble({ message }: { message: Message }) {
  const { usage } = message;

  if (message.role === "error") {
    return (
      <li className="message-error-box">
        <strong>Unable to respond</strong>
        <p>{message.text}</p>
      </li>
    );
  }

  if (message.role === "user") {
    return (
      <li className="message-bubble message-user">
        <p>{message.text}</p>
      </li>
    );
  }

  return (
    <li className="message-bubble message-assistant">
      <div className="assistant-avatar" aria-hidden="true">
        AI
      </div>
      <div className="assistant-content">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeHighlight]}
          components={{
            pre: ({ children }) => {
              if (isValidElement(children)) {
                const codeElement = children as ReactElement<{ className?: string; children?: ReactNode }>;
                return (
                  <CodeBlock className={codeElement.props.className}>
                    {codeElement.props.children}
                  </CodeBlock>
                );
              }
              return <pre>{children}</pre>;
            },
            code: ({ children, className }) =>
              className ? (
                <code className={className}>{children}</code>
              ) : (
                <code className="inline-code">{children}</code>
              ),
          }}
        >
          {message.text}
        </ReactMarkdown>
        {usage && (
          <small className="message-meta">
            {(usage.durationMs / 1000).toFixed(1)}s · {usage.inputTokens} in /{" "}
            {usage.outputTokens} out · ~${usage.costUsd.toFixed(4)}
          </small>
        )}
      </div>
    </li>
  );
}
