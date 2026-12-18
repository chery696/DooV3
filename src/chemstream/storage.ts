export type Account = {
  user: string;
  pass: string;
  coins: number;
  vipUnlocked: number[];
  role?: "admin" | "member";
  banned?: boolean;
};

export type Comment = { user: string; text: string; time: string };

export type FilmRequest = {
  user: string;
  title: string;
  type: string;
  detail: string;
  time: string;
  status: string;
};

export type FilmReport = {
  user: string;
  movie: string;
  ep: number;
  type: string;
  note: string;
  time: string;
  status: string;
};

export type Persist = {
  users: Account[];
  session: string | null;
  likes: Record<string, number[]>;
  later: Record<string, number[]>;
  progress: Record<string, Record<string, number>>;
  done: Record<string, number[]>;
  comments: Record<string, Comment[]>;
  requests: FilmRequest[];
  reports: FilmReport[];
  sources: Record<string, string>;
  light: boolean;
};

const KEY = "chemstream.v1";

export const ADMIN: Account = { user: "admin", pass: "1234", coins: 200, vipUnlocked: [] };

export function emptyPersist(): Persist {
  return {
    users: [],
    session: null,
    likes: {},
    later: {},
    progress: {},
    done: {},
    comments: {},
    requests: [],
    reports: [],
    sources: {},
    light: false,
  };
}

function merge(raw: Partial<Persist>): Persist {
  const base = emptyPersist();
  const users = Array.isArray(raw.users) && raw.users.length > 0 ? raw.users : [ADMIN];
  return {
    ...base,
    ...raw,
    users,
    likes: raw.likes ?? {},
    later: raw.later ?? {},
    progress: raw.progress ?? {},
    done: raw.done ?? {},
    comments: raw.comments ?? {},
    requests: raw.requests ?? [],
    reports: raw.reports ?? [],
    sources: raw.sources ?? {},
    light: Boolean(raw.light),
    session: raw.session ?? null,
  };
}

export function loadPersist(): Persist {
  if (typeof localStorage === "undefined") return { ...emptyPersist(), users: [ADMIN] };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...emptyPersist(), users: [ADMIN] };
    return merge(JSON.parse(raw) as Partial<Persist>);
  } catch {
    return { ...emptyPersist(), users: [ADMIN] };
  }
}

export function savePersist(data: Persist) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* private mode / quota — keep the session in memory */
  }
}

export function nowStamp(): string {
  return new Date().toLocaleString("th-TH");
}

export function currentAccount(db: Persist): Account | null {
  if (!db.session) return null;
  return db.users.find((u) => u.user === db.session) ?? null;
}
