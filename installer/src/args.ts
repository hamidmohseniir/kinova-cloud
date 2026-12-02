export interface ParsedArgs {
  command?: string;
  flags: Record<string, string | boolean>;
  rest: string[];
}

export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const rest: string[] = [];
  let command: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg.startsWith("--")) {
      const separator = arg.indexOf("=");
      if (separator !== -1) {
        flags[arg.slice(2, separator)] = arg.slice(separator + 1);
        continue;
      }
      const key = arg.slice(2);
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("-")) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = true;
      }
    } else if (!arg.startsWith("-") && command === undefined) {
      command = arg;
    } else {
      rest.push(arg);
    }
  }

  return { command, flags, rest };
}
