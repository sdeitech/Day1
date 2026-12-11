import type { Db } from "../config/database.js";
import type { BusinessType, ConversationMessage, MessageRole, Prisma } from "../generated/prisma/client.js";
import { notFound } from "../utils/errors.js";

export interface ChatMessageDto {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export class ConversationService {
  constructor(private readonly db: Db) {}

  async create(): Promise<{ id: string }> {
    return this.db.conversation.create({ data: {}, select: { id: true } });
  }

  async ensure(conversationId?: string): Promise<{ id: string }> {
    if (!conversationId) return this.create();
    const existing = await this.db.conversation.findUnique({ where: { id: conversationId }, select: { id: true } });
    if (!existing) throw notFound("Conversation");
    return existing;
  }

  async addMessage(conversationId: string, role: MessageRole, content: string, metadata?: Prisma.InputJsonValue): Promise<ConversationMessage> {
    const [message] = await this.db.$transaction([
      this.db.conversationMessage.create({ data: { conversationId, role, content, ...(metadata !== undefined ? { metadata } : {}) } }),
      this.db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }),
    ]);
    return message;
  }

  async setContext(conversationId: string, data: { title?: string; businessType?: BusinessType }): Promise<void> {
    await this.db.conversation.update({ where: { id: conversationId }, data });
  }

  /** Most recent messages (all roles) in chronological order, for building model context. */
  async recentMessages(conversationId: string, limit: number): Promise<ConversationMessage[]> {
    const rows = await this.db.conversationMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.reverse();
  }

  /** Conversation transcript for the UI (tool messages are internal and omitted). */
  async getTranscript(conversationId: string) {
    const conversation = await this.db.conversation.findUnique({
      where: { id: conversationId },
      include: { messages: { where: { role: { in: ["USER", "ASSISTANT"] } }, orderBy: { createdAt: "asc" } } },
    });
    if (!conversation) throw notFound("Conversation");
    return {
      id: conversation.id,
      title: conversation.title,
      businessType: conversation.businessType,
      createdAt: conversation.createdAt.toISOString(),
      updatedAt: conversation.updatedAt.toISOString(),
      messages: conversation.messages.map(toChatMessageDto),
    };
  }
}

export function toChatMessageDto(m: ConversationMessage): ChatMessageDto {
  return {
    id: m.id,
    role: m.role === "USER" ? "USER" : "ASSISTANT",
    content: m.content,
    metadata: (m.metadata as Record<string, unknown> | null) ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}
