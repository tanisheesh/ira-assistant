import { ExpenseItem, TaskItem } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { readKey, STORE_KEYS } from "./redis-core";

const MAX_ITEMS = 300;

// ==========================================================
// MASTER TASK LIST
// ==========================================================

export async function listTasks(chatId?: string, status?: TaskItem["status"]): Promise<TaskItem[]> {
  const all = await readKey<TaskItem[]>(STORE_KEYS.tasks, [], true);
  return all.filter((t) => {
    if (chatId && chatId !== "all" && t.chatId !== chatId) return false;
    if (status && t.status !== status) return false;
    return true;
  });
}

export async function addTask(task: TaskItem): Promise<TaskItem> {
  await updateJsonKey<TaskItem[]>(STORE_KEYS.tasks, [], (all) =>
    [task, ...all.filter((t) => t.id !== task.id)].slice(0, MAX_ITEMS)
  );
  return task;
}

function findTask(scoped: TaskItem[], queryOrId: string): TaskItem | undefined {
  const q = queryOrId.trim().toLowerCase();
  const numIdx = Number(q);
  if (q && !Number.isNaN(numIdx) && numIdx >= 1 && numIdx <= scoped.length) {
    return scoped[numIdx - 1];
  }
  return (
    scoped.find((t) => t.id.toLowerCase() === q) ||
    scoped.find((t) => q.length >= 3 && t.title.toLowerCase().includes(q))
  );
}

/** Marks a task done/pending or deletes it, matched by 1-based index, exact id, or title. */
export async function updateTaskStatus(
  queryOrId: string,
  status: TaskItem["status"] | "delete",
  chatId?: string
): Promise<TaskItem | null> {
  let target: TaskItem | null = null;
  await updateJsonKey<TaskItem[]>(STORE_KEYS.tasks, [], (all) => {
    const scoped = all.filter((t) => !chatId || chatId === "all" || t.chatId === chatId);
    const found = findTask(scoped, queryOrId);
    if (!found) {
      target = null;
      return KEEP;
    }
    if (status === "delete") {
      target = found;
      return all.filter((t) => t.id !== found.id);
    }
    const updated: TaskItem = {
      ...found,
      status,
      ...(status === "done" ? { completedAt: new Date().toISOString() } : {}),
    };
    target = updated;
    return all.map((t) => (t.id === found.id ? updated : t));
  });
  return target;
}

// ==========================================================
// GROUP EXPENSE / SPLIT LEDGER
// ==========================================================

export async function listExpenses(
  chatId?: string,
  status?: ExpenseItem["status"]
): Promise<ExpenseItem[]> {
  const all = await readKey<ExpenseItem[]>(STORE_KEYS.expenses, [], true);
  return all.filter((e) => {
    if (chatId && chatId !== "all" && e.chatId !== chatId) return false;
    if (status && e.status !== status) return false;
    return true;
  });
}

export async function addExpense(expense: ExpenseItem): Promise<ExpenseItem> {
  await updateJsonKey<ExpenseItem[]>(STORE_KEYS.expenses, [], (all) =>
    [expense, ...all.filter((e) => e.id !== expense.id)].slice(0, MAX_ITEMS)
  );
  return expense;
}

export async function settleExpense(
  idOrPerson: string,
  chatId?: string
): Promise<ExpenseItem | null> {
  const q = idOrPerson.trim().toLowerCase();
  let settled: ExpenseItem | null = null;
  await updateJsonKey<ExpenseItem[]>(STORE_KEYS.expenses, [], (all) => {
    const target = all.find(
      (e) =>
        e.status === "open" &&
        (!chatId || chatId === "all" || e.chatId === chatId) &&
        (e.id.toLowerCase() === q ||
          e.personName.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q))
    );
    if (!target) {
      settled = null;
      return KEEP;
    }
    const next: ExpenseItem = { ...target, status: "settled", settledAt: new Date().toISOString() };
    settled = next;
    return all.map((e) => (e.id === target.id ? next : e));
  });
  return settled;
}
