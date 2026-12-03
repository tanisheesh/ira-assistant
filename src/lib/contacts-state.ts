/** In-process contact book shared by the contact writers (`contacts.ts`) and readers (`contacts-lookup.ts`). */

export interface NameEntry {
  name: string;
  priority: number; // 3 = phonebook saved name, 2 = verifiedName, 1 = pushName
}

export interface ContactBookSnapshot {
  names: Record<string, NameEntry>;
  lidToJid: Record<string, string>;
  jidToLid: Record<string, string>;
}

export const contactState: {
  book: ContactBookSnapshot;
  loaded: boolean;
  loadedAt: number;
  dirty: boolean;
} = {
  book: { names: {}, lidToJid: {}, jidToLid: {} },
  loaded: false,
  loadedAt: 0,
  dirty: false,
};
