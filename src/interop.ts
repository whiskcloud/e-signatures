export const moduleWith = <M extends object>(mod: M, name: string): M => (name in mod && (mod as Record<string, unknown>)[name] ? mod : (mod as unknown as { default: M }).default);
