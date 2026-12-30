export interface RegistryEntry {
  readonly id: string;
}

export interface Registry<T extends RegistryEntry> {
  readonly name: string;
  register(entry: T, options?: { replace?: boolean }): void;
  get(id: string): T | undefined;
  has(id: string): boolean;
  list(): T[];
}

export function createRegistry<T extends RegistryEntry>(name: string): Registry<T> {
  const entries = new Map<string, T>();

  return {
    name,
    register(entry, options) {
      if (entries.has(entry.id) && !options?.replace) {
        throw new Error(`Registry "${name}" already contains entry "${entry.id}"`);
      }
      entries.set(entry.id, entry);
    },
    get(id) {
      return entries.get(id);
    },
    has(id) {
      return entries.has(id);
    },
    list() {
      return [...entries.values()];
    }
  };
}
