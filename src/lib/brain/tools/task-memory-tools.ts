import {
  addTask,
  deleteMemoryNote,
  listAllMemories,
  listTasks,
  updateTaskStatus,
  upsertMemoryNote,
} from "../../store";
import { MemoryCategory } from "../../types";

import { ToolHandler } from "./tool-types";

/** Master task list and long-term memory tool handlers. */
export const TASK_MEMORY_TOOL_HANDLERS: Record<string, ToolHandler> = {
  async add_task({ decision, cleanHumanCommand, mentions, msg, resolvedChatName, initialReply }) {
    const title = decision.task?.title || cleanHumanCommand;
    const assigneeMention = mentions[0];
    await addTask({
      id: `task_${Date.now().toString(36)}`,
      chatId: msg.chatId,
      chatName: resolvedChatName,
      title,
      assigneeJid: assigneeMention?.jid,
      assigneeName:
        decision.task?.assigneeName || assigneeMention?.displayName || assigneeMention?.bareId,
      dueTime: decision.task?.dueTime,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { replyBody: initialReply || `Added to Master Task List: *${title}* ✅` };
  },

  async list_tasks({ decision, isSelfChat, msg }) {
    const scopeChat = decision.scope === "all_chats" || isSelfChat ? "all" : msg.chatId;
    const tasks = await listTasks(scopeChat);
    if (tasks.length === 0) {
      return {
        replyBody:
          "📋 *Master Task List khali hai!* `Ira add task <title>` likh kar add kar sakte ho.",
      };
    }
    const lines = tasks.slice(0, 15).map((t, idx) => {
      const icon = t.status === "done" ? "✅" : "⬜";
      const assignee = t.assigneeName ? ` _(@${t.assigneeName})_` : "";
      const chatTag = scopeChat === "all" && t.chatName ? ` · ${t.chatName}` : "";
      return `${idx + 1}. ${icon} ${t.title}${assignee}${chatTag}`;
    });
    return {
      replyBody: `📋 *Master Task List (${tasks.filter((t) => t.status === "pending").length} pending):*\n${lines.join("\n")}`,
    };
  },

  async complete_task({ decision, isSelfChat, msg, initialReply }) {
    const updated = await updateTaskStatus(
      decision.taskQuery || "1",
      "done",
      isSelfChat ? "all" : msg.chatId
    );
    return { replyBody: updated ? `Marked done: ✅ *${updated.title}*` : initialReply };
  },

  async delete_task({ decision, isSelfChat, msg, initialReply }) {
    const removed = await updateTaskStatus(
      decision.taskQuery || "1",
      "delete",
      isSelfChat ? "all" : msg.chatId
    );
    return {
      replyBody: removed ? `Removed from Master Task List: 🗑️ *${removed.title}*` : initialReply,
    };
  },

  async save_memory({ decision, msg, resolvedChatName, initialReply }) {
    if (decision.memory) {
      const nowIso = new Date().toISOString();
      const cat: MemoryCategory = decision.memory.category || "general_notes";
      await upsertMemoryNote({
        id: `mem_${Date.now().toString(36)}`,
        category: cat,
        key: decision.memory.key,
        content: decision.memory.content,
        personName: decision.memory.personName,
        tags: decision.memory.tags || [],
        chatId: cat === "chat_specific" ? msg.chatId : undefined,
        chatName: cat === "chat_specific" ? resolvedChatName : undefined,
        source: "explicit",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    return { replyBody: initialReply || "Yaad rakh liya! 🧠" };
  },

  async forget_memory({ decision, cleanHumanCommand }) {
    const deleted = await deleteMemoryNote(decision.memoryQuery || cleanHumanCommand);
    return {
      replyBody: deleted
        ? `Bhool gayi! 🗑️ Removed memory: *${deleted.key}*`
        : "Is naam se koi saved memory nahi mili.",
    };
  },

  async list_memories() {
    const allMems = await listAllMemories();
    if (allMems.length === 0) {
      return {
        replyBody:
          "Abhi koi memory saved nahi hai! `Ira yaad rakhna ...` bol kar save kar sakte ho.",
      };
    }
    const lines = allMems
      .slice(0, 12)
      .map((m, i) => `${i + 1}. 🧠 *[${m.category}] ${m.key}:* ${m.content}`);
    return { replyBody: `🧠 *Saved Memories (${allMems.length}):*\n${lines.join("\n")}` };
  },
};
