export interface ParsedArgs {
  command?: string;
  flags: Record<string, string | boolean>;
  rest: string[];
}

const BOOLEAN_FLAGS = new Set(["help", "version", "json", "no-open"]);

export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const rest: string[] = [];
  let command: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--") {
      rest.push(...argv.slice(index + 1));
      break;
    }
    if (arg === "-h") {
      flags.help = true;
      continue;
    }
    if (arg === "-v") {
      flags.version = true;
      continue;
    }
    if (arg.startsWith("--")) {
      const separator = arg.indexOf("=");
      if (separator !== -1) {
        const key = arg.slice(2, separator);
        flags[key] = arg.slice(separator + 1);
        continue;
      }
      const key = arg.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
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
