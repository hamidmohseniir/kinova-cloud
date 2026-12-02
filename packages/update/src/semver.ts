const VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: (string | number)[];
  raw: string;
}

export function parseVersion(input: string): ParsedVersion | null {
  const match = VERSION_RE.exec(input.trim());
  if (!match) return null;
  const prerelease = (match[4] ?? "")
    .split(".")
    .filter((part) => part.length > 0)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    raw: input.trim(),
  };
}

export function isValidVersion(input: string): boolean {
  return parseVersion(input) !== null;
}

function comparePrerelease(a: ParsedVersion, b: ParsedVersion): number {
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const leftIsNumber = typeof left === "number";
    const rightIsNumber = typeof right === "number";
    if (leftIsNumber && rightIsNumber) {
      if (left !== right) return left < right ? -1 : 1;
      continue;
    }
    if (leftIsNumber) return -1;
    if (rightIsNumber) return 1;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left) throw new Error(`Invalid version: ${a}`);
  if (!right) throw new Error(`Invalid version: ${b}`);
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return comparePrerelease(left, right);
}

export function isAtLeast(version: string, minimum: string): boolean {
  return compareVersions(version, minimum) >= 0;
}

export function isWithinRange(version: string, minimum: string, maximumExclusive?: string): boolean {
  if (compareVersions(version, minimum) < 0) return false;
  if (maximumExclusive && compareVersions(version, maximumExclusive) >= 0) return false;
  return true;
}

export function maxVersion(versions: string[]): string | null {
  let best: string | null = null;
  for (const version of versions) {
    if (!isValidVersion(version)) continue;
    if (best === null || compareVersions(version, best) > 0) best = version;
  }
  return best;
}
