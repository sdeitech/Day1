"use client";

import { sendMessage } from "@/lib/api";
import { MessageBubble, type Message } from "./MessageBubble";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

interface ChatSession {
	id: string;
	title: string;
	messages: Message[];
	updatedAt: number;
}

const SESSIONS_KEY = "chat-ai-sessions";

interface TaskCard {
	title: string;
	description: string;
	prompt: string;
	icon: "code" | "bug" | "css" | "component" | "ux" | "docs";
}

const taskCards: TaskCard[] = [
	{ title: "Explain Code", description: "Understand a file or function", prompt: "Explain what this code does, step by step:", icon: "code" },
	{ title: "Find a Bug", description: "Track down errors and fix them", prompt: "Find the bug in this code and suggest a fix:", icon: "bug" },
	{ title: "Review CSS", description: "Clean up styles and class names", prompt: "Review this CSS for duplication and naming problems:", icon: "css" },
	{ title: "Build Component", description: "Create reusable UI components", prompt: "Help me build a reusable UI component for:", icon: "component" },
	{ title: "Improve UX", description: "Better layout and accessibility", prompt: "Suggest UX and accessibility improvements for this markup:", icon: "ux" },
	{ title: "Write Docs", description: "Document your code clearly", prompt: "Write short documentation for this code:", icon: "docs" },
];

function TaskIcon({ type }: { type: TaskCard["icon"] }) {
	const paths: Record<TaskCard["icon"], ReactNode> = {
		code: <><path d="m8 9-3 3 3 3M16 9l3 3-3 3M14 5l-4 14" /></>,
		bug: <><circle cx="12" cy="12" r="3" /><path d="M8 7l-2-2M16 7l2-2M8 17l-2 2M16 17l2 2M5 12h3M16 12h3M12 5v4M12 15v4" /></>,
		css: <><path d="M7 3h10l-1 16-4 2-4-2L7 3Z" /><path d="M9 8h6M10 12h4" /></>,
		component: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
		ux: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2M7 12h.01M17 12h.01" /></>,
		docs: <><path d="M6 3h9l3 3v15H6V3Z" /><path d="M15 3v4h4M9 11h6M9 15h6M9 18h4" /></>,
	};
	return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[type]}</svg>;
}

function TaskCardButton({ card, onSelect, selected }: { card: TaskCard; onSelect: (card: TaskCard) => void; selected: boolean }) {
	return (
		<button type="button" className={`task-card${selected ? " selected" : ""}`} aria-pressed={selected} onClick={() => onSelect(card)}>
			<span className="task-card-icon"><TaskIcon type={card.icon} /></span>
			<span className="task-card-copy"><strong>{card.title}</strong><small>{card.description}</small></span>
		</button>
	);
}

export function Chat() {
	const [messages, setMessages] = useState<Message[]>([]);
	const [input, setInput] = useState("");
	const [isThinking, setIsThinking] = useState(false);
	const [sessions, setSessions] = useState<ChatSession[]>([]);
	const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
	const [hydrated, setHydrated] = useState(false);
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
	const [selectedTask, setSelectedTask] = useState<string | null>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const bottomRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		try {
			const saved = localStorage.getItem(SESSIONS_KEY);
			if (saved) setSessions(JSON.parse(saved) as ChatSession[]);
		} catch {
			localStorage.removeItem(SESSIONS_KEY);
		} finally {
			setHydrated(true);
		}
	}, []);

	useEffect(() => {
		if (hydrated) localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
	}, [sessions, hydrated]);

	useEffect(() => {
		if (!activeSessionId) return;
		setSessions((items) => items.map((session) =>
			session.id === activeSessionId
				? { ...session, messages, updatedAt: Date.now() }
				: session
		));
	}, [messages, activeSessionId]);

	useEffect(() => {
		if (scrollRef.current) {
			scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
		}
	}, [messages, isThinking]);

	const add = (message: Omit<Message, "id">) =>
		setMessages((list) => [...list, { ...message, id: crypto.randomUUID() }]);

	async function send(text: string) {
		const trimmed = text.trim();
		if (!trimmed || isThinking) return;

		let sessionId = activeSessionId;
		if (!sessionId) {
			sessionId = crypto.randomUUID();
			const title = trimmed.length > 38 ? `${trimmed.slice(0, 38)}…` : trimmed;
			setSessions((items) => [{ id: sessionId as string, title, messages: [], updatedAt: Date.now() }, ...items]);
			setActiveSessionId(sessionId);
		}

		add({ role: "user", text: trimmed });
		setSelectedTask(null);
		setInput("");
		setSessions((items) => items.map((session) => {
			if (session.id !== sessionId) return session;
			const title = session.messages.length === 0
				? (trimmed.length > 38 ? `${trimmed.slice(0, 38)}…` : trimmed)
				: session.title;
			return { ...session, title, updatedAt: Date.now() };
		}));
		setIsThinking(true);
		try {
			const { answer, usage } = await sendMessage(trimmed);
			add({ role: "assistant", text: answer, usage });
		} catch (error) {
			add({ role: "error", text: error instanceof Error ? error.message : "Unknown error." });
		} finally {
			setIsThinking(false);
			setSelectedTask(null);
		}
	}

	async function submit(event?: FormEvent) {
		event?.preventDefault();
		await send(input);
	}

	function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
		if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
			event.preventDefault();
			void send(input);
		}
	}

	function selectTaskPrompt(card: TaskCard) {
		setSelectedTask(card.title);
		const value = `${card.prompt}\n`;
		setInput(value);
		requestAnimationFrame(() => {
			if (inputRef.current) {
				inputRef.current.focus();
				resizeTextarea(inputRef.current);
				inputRef.current.setSelectionRange(value.length, value.length);
			}
		});
	}

	function newChat() {
		setActiveSessionId(null);
		setMessages([]);
		setInput("");
		setIsThinking(false);
		setMobileMenuOpen(false);
		setSelectedTask(null);
	}

	function openSession(session: ChatSession) {
		if (isThinking) return;
		setActiveSessionId(session.id);
		setMessages(session.messages);
		setInput("");
		setMobileMenuOpen(false);
		setSelectedTask(null);
	}

	function clearSessions() {
		setSessions([]);
		setActiveSessionId(null);
		setMessages([]);
		localStorage.removeItem(SESSIONS_KEY);
	}

	const filteredSessions = sessions.filter((session) =>
		session.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
	);

	useEffect(() => {
		if (inputRef.current) resizeTextarea(inputRef.current);
	}, [input]);

	return (
		<div className="app">
			<aside className={`sidebar${mobileMenuOpen ? " open" : ""}`}>
				<div className="sidebar-brand">PROJECT A.I<span>+</span></div>
				<button type="button" className="mobile-sidebar-close" aria-label="Close menu" onClick={() => setMobileMenuOpen(false)}>×</button>
				<div className="new-chat-row">
					<button type="button" className="new-chat-button" onClick={newChat}><span>＋</span> New chat</button>
					<button type="button" className="search-button" aria-label="Search chats" aria-expanded={searchOpen} onClick={() => setSearchOpen((open) => !open)}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></svg>
					</button>
				</div>
				{searchOpen && (
					<div className="history-search">
						<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></svg>
						<input
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							onKeyDown={(event) => { if (event.key === "Escape") setSearchOpen(false); }}
							placeholder="Search conversations"
							aria-label="Search conversations"
							autoFocus
						/>
					</div>
				)}
				<div className="history-heading"><span>Your conversations</span><button type="button" onClick={clearSessions}>Clear All</button></div>
				<nav className="chat-history" aria-label="Recent conversations">
					{filteredSessions.map((session) => (
						<button type="button" key={session.id} className={activeSessionId === session.id ? "selected" : ""} onClick={() => openSession(session)}>
							<span className="history-icon">
								<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H9l-4 4v-4H5V5Z" /><path d="M9 9h6M9 12h4" /></svg>
							</span><span>{session.title}</span>
						</button>
					))}
					{filteredSessions.length === 0 && <p className="history-empty">No conversations yet</p>}
				</nav>
				<div className="sidebar-spacer" />
				<div className="sidebar-profile"><div className="profile-avatar">P</div><strong>Pradeep Chauhan</strong></div>
			</aside>

			{mobileMenuOpen && <button type="button" className="mobile-menu-backdrop" aria-label="Close menu" onClick={() => setMobileMenuOpen(false)} />}

			<main className="chat">
				<button type="button" className="mobile-menu-button" aria-label="Open menu" onClick={() => setMobileMenuOpen(true)}>☰</button>
				<div className="scroll" ref={scrollRef}>
					<div className="column">
						{messages.length === 0 ? (
							<>
								<div className="heading-block">
									<div className="welcome-title">PROJECT A.I<span>+</span></div>
									<h1>Hi! What can I help you with in your code?</h1>
									<p className="welcome-subtitle">Paste your code and pick a task to get started.</p>
								</div>
								<div className="task-grid">
									{taskCards.map((card) => <TaskCardButton key={card.title} card={card} onSelect={selectTaskPrompt} selected={selectedTask === card.title} />)}
								</div>
							</>
						) : (
							<>
								<ul className="message-list">
									{messages.map((message) => <MessageBubble key={message.id} message={message} />)}
								</ul>
								{isThinking && <div className="thinking" aria-label="Thinking"><span /><span /><span /></div>}
								<div ref={bottomRef} />
							</>
						)}
					</div>
				</div>
				<div className="composer">
					<form className={messages.length === 0 ? "welcome-composer" : "conversation-composer"} onSubmit={submit}>
						<textarea
							ref={inputRef}
							value={input}
							onChange={(event) => { setSelectedTask(null); setInput(event.target.value); resizeTextarea(event.target); }}
							onKeyDown={onKeyDown}
							rows={1}
							maxLength={8000}
							aria-label="Your message"
							placeholder="Ask a question or paste your code..."
						/>
						<button type="submit" className="send-button" disabled={!input.trim() || isThinking} aria-label="Send message">➤</button>
					</form>
				</div>
			</main>
		</div>
	);
}

function resizeTextarea(textarea: HTMLTextAreaElement) {
	textarea.style.height = "40px";
	textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
	textarea.style.overflowY = textarea.scrollHeight > 200 ? "scroll" : "hidden";
}
