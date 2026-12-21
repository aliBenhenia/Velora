"use client";

import React, {
    createContext,
    useContext,
    useEffect,
    useState,
    useCallback,
    useMemo,
    useRef,
    ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useWebSocket } from "./WebSocketContext";
import { ChatState, Message, User, ConversationCache } from "@/types/chat.types";
import { chatService, notificationService } from "@/services/chat.services";
import {
    ChatMessage,
    TypingStartMessage,
    TypingStopMessage,
} from "@/types/websocket.types";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";

// ==== Context Types ====

interface ChatContextType {
    // State
    state: ChatState;

    // Actions
    selectUser: (userId: string) => Promise<void>;
    sendMessage: () => Promise<void>;
    loadMoreMessages: () => Promise<void>;
    handleTyping: (isTyping: boolean) => void;
    retryFailedMessage: (messageId: string) => void;
    clearError: () => void;
    toggleSound: () => void;
    toggleSidebar: () => void;
    setSearchTerm: (term: string) => void;
    setNewMessage: (message: string) => void;
    removeFromMatches: (userId: string) => void;
    // removeUserFromChatList: (userId: string) => void;

    // Helpers
    getUnreadCount: (userId: string) => number;
    getLastMessage: (userId: string) => { content: string; timestamp: string; senderId: string } | null;
    clearUnreadCount: (userId: string) => void;
    fetchUsers: (silent?: boolean) => Promise<void>;

    // Refs (for components that need direct access)
    refs: {
        messagesContainerRef: React.RefObject<HTMLDivElement | null>;
        messagesEndRef: React.RefObject<HTMLDivElement | null>;
        textareaRef: React.RefObject<HTMLTextAreaElement | null>;
        loadMoreTriggerRef: React.RefObject<HTMLDivElement | null>;
    };
}

// ==== Initial State ====

const initialState: ChatState = {
    users: [],
    currentUserId: "",
    selectedUserId: null,
    messages: [],
    loading: true,
    loadingMore: false,
    hasMoreMessages: false,
    nextCursor: null,
    totalMessages: 0,
    newMessage: "",
    sending: false,
    searchTerm: "",
    typingUsers: new Set(),
    soundEnabled: true,
    notificationPermission: "default",
    sidebarOpen: false,
    isMobile: false,
    error: null,
    connectionStatus: "disconnected",
    conversationMeta: {},
    totalUnread: 0,
};

/**
 * Adds a message once. The same one can arrive twice: from the request that sent it and from the
 * live connection. A message still being sent is replaced by its saved version.
 */
const mergeMessage = (list: Message[], incoming: Message, tempId?: string): Message[] => {
    const known = list.some((m) => m.id === incoming.id);
    const pending = tempId
        ? list.findIndex((m) => m.id === tempId)
        : list.findIndex((m) => m.isSending && m.senderId === incoming.senderId && m.content === incoming.content);
    if (known) return pending >= 0 ? list.filter((_, index) => index !== pending) : list;
    if (pending >= 0) return list.map((m, index) => (index === pending ? incoming : m));
    return [...list, incoming];
};

const TYPING_REPEAT_MS = 2000;
const TYPING_IDLE_MS = 3000;
const TYPING_EXPIRES_MS = 6000;

// ==== Context ====

const ChatContext = createContext<ChatContextType | undefined>(undefined);

// ==== Provider ====

interface ChatProviderProps {
    children: ReactNode;
}

export const ChatProvider: React.FC<ChatProviderProps> = ({ children }) => {
    const router = useRouter();
    const searchParams = useSearchParams();
    const pathname = usePathname();
    const { send, registerHandler, connectionStatus, isConnected } = useWebSocket();

    const [state, setState] = useState<ChatState>(initialState);

    // Refs
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const loadMoreTriggerRef = useRef<HTMLDivElement>(null);
    const observerRef = useRef<IntersectionObserver | null>(null);

    // State references for WebSocket callbacks
    const currentStateRef = useRef<{
        currentUserId: string;
        selectedUserId: string | null;
        messages: Message[];
        users: User[];
        soundEnabled: boolean;
    }>({
        currentUserId: "",
        selectedUserId: null,
        messages: [],
        users: [],
        soundEnabled: true,
    });

    // Conversation cache for instant switching
    const conversationCache = useRef<ConversationCache>({});
    const initializationRef = useRef({ initialized: false });
    // A conversation only counts as open while the chat page is on screen.
    const chatOpenRef = useRef(false);
    useEffect(() => {
        chatOpenRef.current = pathname === "/chat";
    }, [pathname]);
    const typingTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
    const typingSent = useRef<{ at: number; idle: ReturnType<typeof setTimeout> | null }>({ at: 0, idle: null });

    // Update connection status from WebSocket context
    useEffect(() => {
        setState((prev) => ({ ...prev, connectionStatus }));
    }, [connectionStatus]);

    // Update state ref when state changes
    useEffect(() => {
        currentStateRef.current = {
            currentUserId: state.currentUserId,
            selectedUserId: state.selectedUserId,
            messages: state.messages,
            users: state.users,
            soundEnabled: state.soundEnabled,
        };
    }, [
        state.currentUserId,
        state.selectedUserId,
        state.messages,
        state.users,
        state.soundEnabled,
    ]);

    // ==== WebSocket Handlers ====

    const clearTyping = useCallback((userId: string) => {
        clearTimeout(typingTimers.current.get(userId));
        typingTimers.current.delete(userId);
        setState((prev) => {
            if (!prev.typingUsers.has(userId)) return prev;
            const typingUsers = new Set(prev.typingUsers);
            typingUsers.delete(userId);
            return { ...prev, typingUsers };
        });
    }, []);

    // Handle incoming chat messages, our own from another tab included
    const handleChatMessage = useCallback(
        (data: ChatMessage) => {
            const event = data as unknown as { messageId: string; senderId: string; receiverId: string; content: string; timestamp: string };
            if (!event.senderId || !event.content) return;

            const { currentUserId, selectedUserId, users, soundEnabled } = currentStateRef.current;
            const mine = event.senderId === currentUserId;
            const otherId = mine ? event.receiverId : event.senderId;
            const onScreen = chatOpenRef.current && document.visibilityState === "visible" && selectedUserId === otherId;

            const message: Message = {
                id: String(event.messageId),
                senderId: event.senderId,
                receiverId: event.receiverId,
                content: event.content,
                timestamp: event.timestamp,
                read: false,
            };

            setState((prev) => {
                const meta = prev.conversationMeta[otherId] ?? { unreadCount: 0, lastMessage: null };
                const unread = !mine && !onScreen ? 1 : 0;
                const isOpen = prev.selectedUserId === otherId;
                return {
                    ...prev,
                    messages: isOpen ? mergeMessage(prev.messages, message) : prev.messages,
                    totalMessages:
                        isOpen && !prev.messages.some((m) => m.id === message.id) ? prev.totalMessages + 1 : prev.totalMessages,
                    conversationMeta: {
                        ...prev.conversationMeta,
                        [otherId]: {
                            unreadCount: meta.unreadCount + unread,
                            lastMessage: { content: message.content, timestamp: message.timestamp, senderId: message.senderId },
                        },
                    },
                    totalUnread: prev.totalUnread + unread,
                };
            });

            if (mine) return;
            clearTyping(otherId);

            if (onScreen) {
                void chatService.markAsRead(otherId);
                return;
            }
            notificationService.playSound(soundEnabled);
            const senderName = users.find((u) => u.id === otherId)?.username || "Someone";
            const preview = message.content.length > 100 ? `${message.content.slice(0, 100)}...` : message.content;
            notificationService.showBrowserNotification("New Message", `${senderName}: ${preview}`);
            toast.success(`New message from ${senderName}`, { description: preview, duration: 4000 });
        },
        [clearTyping]
    );

    const handleTypingStart = useCallback((data: TypingStartMessage) => {
        const { senderId } = data;
        clearTimeout(typingTimers.current.get(senderId));
        // The "stopped" event can get lost, for example when the other person closes the page.
        typingTimers.current.set(senderId, setTimeout(() => clearTyping(senderId), TYPING_EXPIRES_MS));
        setState((prev) => ({ ...prev, typingUsers: new Set(prev.typingUsers).add(senderId) }));
    }, [clearTyping]);

    const handleTypingStop = useCallback((data: TypingStopMessage) => clearTyping(data.senderId), [clearTyping]);

    const handleMessagesRead = useCallback((data: { readerId: string }) => {
        setState((prev) => {
            if (prev.selectedUserId !== data.readerId) return prev;
            return {
                ...prev,
                messages: prev.messages.map((m) => (m.receiverId === data.readerId && !m.read ? { ...m, read: true } : m)),
            };
        });
    }, []);

    // Register WebSocket handlers
    useEffect(() => {
        const unsubscribeChatMessage = registerHandler("chat_message", handleChatMessage);
        const unsubscribeTypingStart = registerHandler("typing_start", handleTypingStart);
        const unsubscribeTypingStop = registerHandler("typing_stop", handleTypingStop);

        const unsubscribeRead = registerHandler("messages_read", handleMessagesRead);

        return () => {
            unsubscribeRead();
            unsubscribeChatMessage();
            unsubscribeTypingStart();
            unsubscribeTypingStop();
        };
    }, [registerHandler, handleChatMessage, handleTypingStart, handleTypingStop, handleMessagesRead]);

    // ==== Data Fetching ====

    const fetchCurrentUser = useCallback(async () => {
        try {
            const response = await chatService.getCurrentUser();
            const user = response.user;
            setState((prev) => ({
                ...prev,
                currentUserId: user.id.toString(),
                error: null,
            }));
            return user.id.toString();
        } catch (error) {
            console.error("Failed to get current user:", error);

            try {
                const usersResponse = await chatService.getUsers();
                if (usersResponse.currentUserId) {
                    setState((prev) => ({
                        ...prev,
                        currentUserId: usersResponse.currentUserId.toString(),
                        error: null,
                    }));
                    return usersResponse.currentUserId.toString();
                }
            } catch (fallbackError) {
                console.error("Fallback also failed:", fallbackError);
                setState((prev) => ({
                    ...prev,
                    error: "Failed to authenticate. Please refresh the page.",
                }));
            }

            throw error;
        }
    }, []);

    const fetchUsers = useCallback(async (silent = false) => {
        try {
            if (!silent) setState((prev) => ({ ...prev, loading: true, error: null }));
            const response = await chatService.getUsers();

            const conversationMeta: Record<string, any> = {};
            let totalUnread = 0;

            for (const user of response.users) {
                const unreadCount = (user as any).unreadCount || 0;
                const lastMessage = (user as any).lastMessage || null;

                conversationMeta[user.id] = {
                    unreadCount,
                    lastMessage,
                };
                totalUnread += unreadCount;
            }

            setState((prev) => ({
                ...prev,
                users: response.users,
                conversationMeta,
                totalUnread,
                error: null,
            }));
        } catch (error) {
            console.error("Failed to fetch users:", error);
            setState((prev) => ({
                ...prev,
                error: "Failed to load users. Please try again.",
            }));
        } finally {
            if (!silent) setState((prev) => ({ ...prev, loading: false }));
        }
    }, []);

    const fetchMessages = useCallback(
        async (userId: string, cursor: string | null = null, isLoadMore = false, silent = false) => {
            if (!userId) return;

            try {
                if (isLoadMore) {
                    setState((prev) => ({ ...prev, loadingMore: true, error: null }));
                } else if (!silent) {
                    setState((prev) => ({ ...prev, loading: true, error: null }));
                }

                const data = await chatService.getMessages(userId, cursor ?? undefined, 20);

                const normalized = (data.messages || []).map((m) => ({
                    ...m,
                    id: String(m.id),
                    senderId: String(m.senderId),
                    receiverId: String(m.receiverId),
                }));

                // Defensive deduplication (Layer 2)
                const seenIds = new Set();
                const deduplicated = normalized.filter((msg) => {
                    const id = msg.databaseId || msg.id;
                    if (seenIds.has(id)) {
                        console.warn(`[ChatContext] Defensive fix: Duplicate message detected from backend:`, id);
                        return false;
                    }
                    seenIds.add(id);
                    return true;
                });

                deduplicated.sort(
                    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
                );

                // The person may have opened another conversation while this one was loading.
                if (currentStateRef.current.selectedUserId && currentStateRef.current.selectedUserId !== userId) return;

                setState((prev) => {
                    const shown = new Set(deduplicated.map((m) => m.id));
                    const pending = prev.messages.filter((m) => m.isSending);
                    const newMessages = isLoadMore
                        ? [...deduplicated, ...prev.messages.filter((m) => !shown.has(m.id))]
                        : [...deduplicated, ...(silent ? pending : [])];

                    conversationCache.current[userId] = {
                        messages: newMessages,
                        timestamp: Date.now(),
                        totalMessages: data.pagination?.totalMessages || 0,
                    };

                    const lastMsg = newMessages[newMessages.length - 1];
                    const newConversationMeta = { ...prev.conversationMeta };

                    newConversationMeta[userId] = { ...(newConversationMeta[userId] ?? { unreadCount: 0, lastMessage: null }) };

                    if (lastMsg) {
                        newConversationMeta[userId].lastMessage = {
                            content: lastMsg.content,
                            timestamp: lastMsg.timestamp,
                            senderId: lastMsg.senderId,
                        };
                    }

                    return {
                        ...prev,
                        messages: newMessages,
                        loading: false,
                        loadingMore: false,
                        hasMoreMessages: data.pagination?.hasMore || false,
                        nextCursor: data.pagination?.nextCursor || null,
                        totalMessages: data.pagination?.totalMessages || 0,
                        conversationMeta: newConversationMeta,
                        error: null,
                    };
                });

                if (!isLoadMore && normalized.length > 0) {
                    await chatService.markAsRead(userId);

                    setState((prev) => {
                        const newConversationMeta = { ...prev.conversationMeta };
                        const prevUnread = newConversationMeta[userId]?.unreadCount || 0;

                        if (newConversationMeta[userId]) {
                            newConversationMeta[userId] = { ...newConversationMeta[userId], unreadCount: 0 };
                        }

                        return {
                            ...prev,
                            conversationMeta: newConversationMeta,
                            totalUnread: Math.max(0, prev.totalUnread - prevUnread),
                        };
                    });
                }
            } catch (error: unknown) {
                console.error("Failed to fetch messages:", error);
                setState((prev) => ({
                    ...prev,
                    loading: false,
                    loadingMore: false,
                    error: error instanceof Error ? error.message : "Failed to load messages",
                }));
            }
        },
        []
    );

    // After a dropped connection, load what was missed in the meantime.
    const wasConnected = useRef(false);
    const resync = useCallback(() => {
        chatService.clearCache();
        void fetchUsers(true);
        const { selectedUserId } = currentStateRef.current;
        if (selectedUserId && chatOpenRef.current) void fetchMessages(selectedUserId, null, false, true);
    }, [fetchUsers, fetchMessages]);

    useEffect(() => registerHandler("sync", resync), [registerHandler, resync]);
    useEffect(() => {
        if (!isConnected) return;
        if (wasConnected.current) resync();
        wasConnected.current = true;
    }, [isConnected, resync]);

    // Coming back to the chat page or tab: show the open conversation as it is now, and mark it read.
    useEffect(() => {
        const refresh = () => {
            const { selectedUserId } = currentStateRef.current;
            if (document.visibilityState === "visible" && chatOpenRef.current && selectedUserId)
                void fetchMessages(selectedUserId, null, false, true);
        };
        if (pathname === "/chat") refresh();
        document.addEventListener("visibilitychange", refresh);
        return () => document.removeEventListener("visibilitychange", refresh);
    }, [pathname, fetchMessages]);

    // ==== Actions ====

    const selectUser = useCallback(
        async (rawUserId: string) => {
            const userId = String(rawUserId);
            if (userId === state.selectedUserId) return;
            currentStateRef.current.selectedUserId = userId;

            const cached = conversationCache.current[userId];
            const cachedMessages = cached?.messages || [];

            setState((prev) => ({
                ...prev,
                selectedUserId: userId,
                messages: cachedMessages,
                loading: true,
                hasMoreMessages: false,
                nextCursor: null,
                totalMessages: cached?.totalMessages || 0,
                newMessage: "",
                error: null,
            }));

            const params = new URLSearchParams(searchParams ? searchParams.toString() : "");
            params.set("user", userId);
            params.delete("id");
            router.replace(`?${params.toString()}`, { scroll: false });

            if (state.isMobile) {
                setState((prev) => ({ ...prev, sidebarOpen: false }));
            }

            await fetchMessages(userId);
        },
        [state.selectedUserId, state.isMobile, router, searchParams, fetchMessages]
    );

    const handleTypingRef = useRef<(isTyping: boolean) => void>(() => undefined);

    const sendQueue = useRef<Promise<unknown>>(Promise.resolve());
    const sendMessage = useCallback(async () => {
        const messageContent = state.newMessage.trim();
        if (!messageContent || !state.selectedUserId || !state.currentUserId) {
            return;
        }

        const targetUserId = state.selectedUserId;

        const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const tempMessage: Message = {
            id: tempId,
            senderId: state.currentUserId,
            receiverId: state.selectedUserId,
            content: messageContent,
            timestamp: new Date().toISOString(),
            read: false,
            isSending: true,
        };

        setState((prev) => ({
            ...prev,
            messages: [...prev.messages, tempMessage],
            newMessage: "",
            error: null,
        }));

        // Send typing stop via centralized WebSocket
        handleTypingRef.current(false);

        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            textareaRef.current.focus();
        }

        try {
            // Several quick messages go out one after the other, so they keep their order.
            const sent = sendQueue.current
                .catch(() => undefined)
                .then(() => chatService.sendMessage(targetUserId, messageContent));
            sendQueue.current = sent;
            const saved = await sent;

            setState((prev) => ({
                ...prev,
                messages:
                    prev.selectedUserId === targetUserId
                        ? mergeMessage(
                              prev.messages,
                              {
                                  ...tempMessage,
                                  id: String(saved.id),
                                  timestamp: saved.timestamp,
                                  isSending: false,
                              },
                              tempId
                          )
                        : prev.messages,
            }));
        } catch (err: any) {
            console.error("❌ Failed to send message:", err);

            setState(prev => ({
                ...prev,
                messages: prev.messages.filter(m => m.id !== tempId)
            }));

            if (err.response?.status === 403) {
                if (err.response?.data?.error === "NOT_MATCHED") {
                    removeFromMatches(targetUserId);
                    toast.error("You are no longer matched with this user.");
                } else {
                    toast.error("You are blocking or blocked by this user.");
                    setState(prev => {
                        const updatedUsers = prev.users.map(u => 
                            u.id === targetUserId 
                            ? { ...u, is_blocked: true } 
                            : u
                        );
                        return {
                            ...prev,
                            users: updatedUsers
                        };
                    });
                }
            } else {
                toast.error(errorMessage(err, "Failed to send message. Please try again."));
            }

            setTimeout(() => {
                // Give the text back, unless something new has been typed.
                setState((prev) => (prev.newMessage ? prev : { ...prev, newMessage: messageContent }));
            }, 100);
        }
    }, [state.newMessage, state.selectedUserId, state.currentUserId]);

    const loadMoreMessages = useCallback(async () => {
        if (state.nextCursor && !state.loadingMore && state.hasMoreMessages && state.selectedUserId) {
            await fetchMessages(state.selectedUserId, state.nextCursor, true);
        }
    }, [state.nextCursor, state.loadingMore, state.hasMoreMessages, state.selectedUserId, fetchMessages]);

    const handleTyping = useCallback(
        (isTyping: boolean) => {
            const receiverId = state.selectedUserId;
            const sent = typingSent.current;
            if (sent.idle) clearTimeout(sent.idle);
            sent.idle = null;
            if (!isConnected || !receiverId) return;

            const stop = () => {
                if (sent.at) send({ type: "typing_stop", receiverId });
                sent.at = 0;
            };
            if (!isTyping) return stop();

            // One event every two seconds is enough, not one per key.
            if (Date.now() - sent.at > TYPING_REPEAT_MS) {
                send({ type: "typing_start", receiverId });
                sent.at = Date.now();
            }
            sent.idle = setTimeout(stop, TYPING_IDLE_MS);
        },
        [isConnected, state.selectedUserId, send]
    );

    useEffect(() => {
        handleTypingRef.current = handleTyping;
    }, [handleTyping]);

    const retryFailedMessage = useCallback(
        (messageId: string) => {
            const failedMessage = state.messages.find((msg) => msg.id === messageId && msg.isFailed);
            if (failedMessage && state.selectedUserId) {
                setState((prev) => ({
                    ...prev,
                    newMessage: failedMessage.content,
                    messages: prev.messages.filter((msg) => msg.id !== messageId),
                }));

                setTimeout(() => {
                    textareaRef.current?.focus();
                }, 100);
            }
        },
        [state.messages, state.selectedUserId]
    );

    const clearError = useCallback(() => {
        setState((prev) => ({ ...prev, error: null }));
    }, []);

    const toggleSound = useCallback(() => {
        setState((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }));
    }, []);

    const toggleSidebar = useCallback(() => {
        setState((prev) => ({ ...prev, sidebarOpen: !prev.sidebarOpen }));
    }, []);

    const setSearchTerm = useCallback((term: string) => {
        setState((prev) => ({ ...prev, searchTerm: term }));
    }, []);

    const setNewMessage = useCallback((message: string) => {
        setState((prev) => ({ ...prev, newMessage: message }));
    }, []);

    const removeFromMatches = useCallback((userId: string) => {
        setState((prev) => ({
            ...prev,
            users: prev.users.filter((u) => u.id.toString() !== userId.toString()),
            selectedUserId: prev.selectedUserId?.toString() === userId.toString() ? null : prev.selectedUserId,
        }));
    }, []);

    // const removeUserFromChatList = useCallback((userId: string) => {
    //     setState((prev) => ({
    //         ...prev,
    //         users: prev.users.filter((u) => u.id.toString() !== userId.toString()),
    //         selectedUserId: prev.selectedUserId?.toString() === userId.toString() ? null : prev.selectedUserId,
    //     }));
    // }, []);

    // Helpers
    const getUnreadCount = useCallback(
        (userId: string) => state.conversationMeta[userId]?.unreadCount || 0,
        [state.conversationMeta]
    );

    const getLastMessage = useCallback(
        (userId: string) => state.conversationMeta[userId]?.lastMessage || null,
        [state.conversationMeta]
    );

    const clearUnreadCount = useCallback((userId: string) => {
        setState((prev) => {
            const newConversationMeta = { ...prev.conversationMeta };
            const prevUnread = newConversationMeta[userId]?.unreadCount || 0;

            if (newConversationMeta[userId]) {
                newConversationMeta[userId] = { ...newConversationMeta[userId], unreadCount: 0 };
            }

            return {
                ...prev,
                conversationMeta: newConversationMeta,
                totalUnread: Math.max(0, prev.totalUnread - prevUnread),
            };
        });
    }, []);

    // Listen for match refreshes
    useEffect(() => {
        const handleNewMatch = async () => {
            chatService.clearCache();
            await fetchUsers(true);
        };

        window.addEventListener('refresh_matches', handleNewMatch);
        return () => {
            window.removeEventListener('refresh_matches', handleNewMatch);
        };
    }, [fetchUsers]);

    // ==== Initialization ====

    useEffect(() => {
        notificationService.initialize();

        if ("Notification" in window) {
            setState((prev) => ({
                ...prev,
                notificationPermission: Notification.permission,
            }));
        }

        const checkScreenSize = () => {
            const isMobile = window.innerWidth < 768;
            setState((prev) => ({
                ...prev,
                isMobile,
                sidebarOpen: isMobile ? false : prev.sidebarOpen,
            }));
        };

        checkScreenSize();
        window.addEventListener("resize", checkScreenSize);

        return () => {
            window.removeEventListener("resize", checkScreenSize);
        };
    }, []);

    // Initialize from URL
    useEffect(() => {
        const initializeFromURL = async () => {
            const urlUser = searchParams ? searchParams.get("user") : null;
            if (urlUser) {
                try {
                    const usersResponse = await chatService.getUsers();
                    const userExists = usersResponse.users.some((user: User) => user.id === urlUser);

                    if (userExists) {
                        await selectUser(urlUser);
                    } else {
                        const params = new URLSearchParams(searchParams ? searchParams.toString() : "");
                        params.delete("user");
                        router.replace(`?${params.toString()}`, { scroll: false });
                        setState((prev) => ({ ...prev, error: "Selected user not found" }));
                    }
                } catch (error) {
                    console.error("Failed to validate user from URL:", error);
                    setState((prev) => ({ ...prev, error: "Failed to load user data" }));
                }
            }
        };

        initializeFromURL();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams]);

    // Initialize app
    useEffect(() => {
        if (initializationRef.current.initialized) return;

        initializationRef.current.initialized = true;

        const initializeApp = async () => {
            try {
                await fetchCurrentUser();
                await fetchUsers();
            } catch (error) {
                console.error("Failed to initialize chat:", error);
                setState((prev) => ({
                    ...prev,
                    error: "Failed to initialize. Please refresh the page.",
                    loading: false,
                }));
            }
        };

        initializeApp();

        return () => {
            initializationRef.current.initialized = false;
            notificationService.cleanup();
            chatService.clearCache();
        };
    }, [fetchCurrentUser, fetchUsers]);

    // Auto-resize textarea
    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = "auto";
            textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
        }
    }, [state.newMessage]);

    // Auto-scroll to bottom
    useEffect(() => {
        if (state.messages.length > 0 && !state.loadingMore && !state.loading) {
            setTimeout(() => {
                messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
            }, 100);
        }
    }, [state.messages.length, state.loadingMore, state.loading]);

    // Intersection Observer for lazy loading
    useEffect(() => {
        if (!loadMoreTriggerRef.current || !state.hasMoreMessages) return;

        observerRef.current = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && !state.loadingMore && state.hasMoreMessages) {
                    loadMoreMessages();
                }
            },
            {
                threshold: 0.1,
                rootMargin: "100px",
            }
        );

        observerRef.current.observe(loadMoreTriggerRef.current);

        return () => {
            if (observerRef.current) {
                observerRef.current.disconnect();
            }
        };
    }, [state.hasMoreMessages, state.loadingMore, loadMoreMessages]);

    // ==== Context Value ====

    const value = useMemo(
        () => ({
            state,
            selectUser,
            sendMessage,
            loadMoreMessages,
            handleTyping,
            retryFailedMessage,
            clearError,
            toggleSound,
            toggleSidebar,
            setSearchTerm,
            setNewMessage,
            removeFromMatches,
            // removeUserFromChatList,
            getUnreadCount,
            getLastMessage,
            clearUnreadCount,
            fetchUsers,
            refs: {
                messagesContainerRef,
                messagesEndRef,
                textareaRef,
                loadMoreTriggerRef,
            },
        }),
        [
            state,
            selectUser,
            sendMessage,
            loadMoreMessages,
            handleTyping,
            retryFailedMessage,
            clearError,
            toggleSound,
            toggleSidebar,
            setSearchTerm,
            setNewMessage,
            removeFromMatches,
            // removeUserFromChatList,
            getUnreadCount,
            getLastMessage,
            clearUnreadCount,
            fetchUsers,
        ]
    );

    return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

// ==== Hook ====

export const useChat = (): ChatContextType => {
    const context = useContext(ChatContext);
    if (!context) {
        throw new Error("useChat must be used within a ChatProvider");
    }
    return context;
};
