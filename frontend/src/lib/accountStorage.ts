/**
 * Data kept on the device, separately for each account.
 *
 * Older versions used one shared copy, so a second person on the same phone saw the
 * first person's data. That old copy is never deleted. It is handed over only when it
 * clearly belongs to the account that is signed in.
 */
export interface Account {
  id: string;
  created_at?: string;
}

const accountKey = (base: string, account: Account | null) => `${base}:${account?.id ?? "guest"}`;

function parse<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch (err) {
    console.error(`Could not read ${key}:`, err);
    return null;
  }
}

// Accounts that have used SmartFit on this device, from the per-account progress keys
function accountsOnDevice(): string[] {
  const prefix = "smartfit-gamification:";
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix) && key !== `${prefix}guest`)
    .map((key) => key.slice(prefix.length));
}

function ownsOldCopy(account: Account | null, oldestEntry?: string): boolean {
  const others = accountsOnDevice().filter((id) => id !== account?.id);
  if (others.length > 0) return false;
  if (!account || !oldestEntry) return true;
  // An account made after the data cannot be the one that saved it
  const entryTime = new Date(oldestEntry).getTime();
  if (!account.created_at || Number.isNaN(entryTime)) return true;
  return new Date(account.created_at).getTime() <= entryTime + 24 * 60 * 60 * 1000;
}

/** `oldestEntry` gives the date of the earliest entry, to check whose old data it is. */
export function readForAccount<T>(
  base: string,
  account: Account | null,
  oldestEntry?: (data: T) => string | undefined
): T | null {
  const key = accountKey(base, account);
  if (localStorage.getItem(key) !== null) return parse<T>(key);

  // Someone who tried SmartFit first and then signed up keeps what they entered
  if (account && accountsOnDevice().every((id) => id === account.id)) {
    const asVisitor = parse<T>(accountKey(base, null));
    if (asVisitor !== null) {
      writeForAccount(base, account, asVisitor);
      return asVisitor;
    }
  }

  const old = parse<T>(base);
  const claimedBy = localStorage.getItem(`${base}:claimed-by`);
  if (old === null || (claimedBy && claimedBy !== (account?.id ?? "guest"))) return null;
  if (!ownsOldCopy(account, oldestEntry?.(old))) return null;

  // Copied, not moved
  writeForAccount(base, account, old);
  localStorage.setItem(`${base}:claimed-by`, account?.id ?? "guest");
  return old;
}

/** Returns false when the device could not store it, for example because it is full. */
export function writeForAccount(base: string, account: Account | null, data: unknown): boolean {
  try {
    localStorage.setItem(accountKey(base, account), JSON.stringify(data));
    return true;
  } catch (err) {
    console.error(`Could not store ${base}:`, err);
    return false;
  }
}
