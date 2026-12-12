import { randomUUID } from 'node:crypto';
import type { AuthUser } from '@virallens/shared';
import { sessions, users, type Database } from '@virallens/db';
import { and, eq, gt, isNull } from 'drizzle-orm';

export class DuplicateEmailError extends Error {
  constructor(message = 'An account with this email already exists') {
    super(message);
    this.name = 'DuplicateEmailError';
  }
}

export interface CreateUserInput {
  name: string | null;
  email: string;
  passwordHash: string;
}

export interface UserWithPassword extends AuthUser {
  passwordHash: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CreateSessionInput {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface ActiveSessionLookup {
  session: SessionRecord;
  user: AuthUser;
}

export interface AuthStore {
  createUser(input: CreateUserInput): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<UserWithPassword | null>;
  findUserById(id: string): Promise<AuthUser | null>;
  createSession(input: CreateSessionInput): Promise<SessionRecord>;
  findActiveSessionByTokenHash(tokenHash: string, now?: Date): Promise<ActiveSessionLookup | null>;
  revokeSessionByTokenHash(tokenHash: string, now?: Date): Promise<boolean>;
}

function toAuthUser(row: {
  id: string;
  name: string | null;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}): AuthUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const pgCode =
    (error as { code?: unknown; cause?: { code?: unknown } }).code ??
    (error as { cause?: { code?: unknown } }).cause?.code;
  return pgCode === '23505';
}

/**
 * PostgreSQL-backed authentication and session store using Drizzle ORM.
 */
export class PostgresAuthStore implements AuthStore {
  private readonly resolveDb: () => Database;

  constructor(dbOrProvider: Database | (() => Database)) {
    this.resolveDb = typeof dbOrProvider === 'function' ? dbOrProvider : () => dbOrProvider;
  }

  private get db(): Database {
    return this.resolveDb();
  }

  async createUser(input: CreateUserInput): Promise<AuthUser> {
    try {
      const [created] = await this.db
        .insert(users)
        .values({
          name: input.name,
          email: input.email,
          passwordHash: input.passwordHash,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        });

      if (!created) {
        throw new Error('Failed to insert user');
      }

      return toAuthUser(created);
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new DuplicateEmailError();
      }
      throw error;
    }
  }

  async findUserByEmail(email: string): Promise<UserWithPassword | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        passwordHash: users.passwordHash,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      ...toAuthUser(row),
      passwordHash: row.passwordHash,
    };
  }

  async findUserById(id: string): Promise<AuthUser | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    return row ? toAuthUser(row) : null;
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const [created] = await this.db
      .insert(sessions)
      .values({
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      })
      .returning({
        id: sessions.id,
        userId: sessions.userId,
        tokenHash: sessions.tokenHash,
        expiresAt: sessions.expiresAt,
        revokedAt: sessions.revokedAt,
        createdAt: sessions.createdAt,
      });

    if (!created) {
      throw new Error('Failed to create session');
    }

    return created;
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date = new Date(),
  ): Promise<ActiveSessionLookup | null> {
    const [row] = await this.db
      .select({
        session: {
          id: sessions.id,
          userId: sessions.userId,
          tokenHash: sessions.tokenHash,
          expiresAt: sessions.expiresAt,
          revokedAt: sessions.revokedAt,
          createdAt: sessions.createdAt,
        },
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        },
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
        ),
      )
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      session: row.session,
      user: toAuthUser(row.user),
    };
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date = new Date()): Promise<boolean> {
    const updated = await this.db
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });

    return updated.length > 0;
  }
}

/**
 * In-memory authentication and session store for isolated unit/HTTP tests.
 */
export class InMemoryAuthStore implements AuthStore {
  private readonly usersById = new Map<
    string,
    {
      id: string;
      name: string | null;
      email: string;
      passwordHash: string;
      createdAt: Date;
      updatedAt: Date;
    }
  >();
  private readonly userIdsByEmail = new Map<string, string>();
  private readonly sessionsByTokenHash = new Map<string, SessionRecord>();

  async createUser(input: CreateUserInput): Promise<AuthUser> {
    if (this.userIdsByEmail.has(input.email)) {
      throw new DuplicateEmailError();
    }

    const now = new Date();
    const record = {
      id: randomUUID(),
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      createdAt: now,
      updatedAt: now,
    };

    this.usersById.set(record.id, record);
    this.userIdsByEmail.set(record.email, record.id);
    return toAuthUser(record);
  }

  async findUserByEmail(email: string): Promise<UserWithPassword | null> {
    const userId = this.userIdsByEmail.get(email);
    if (!userId) {
      return null;
    }
    const record = this.usersById.get(userId);
    if (!record) {
      return null;
    }
    return {
      ...toAuthUser(record),
      passwordHash: record.passwordHash,
    };
  }

  async findUserById(id: string): Promise<AuthUser | null> {
    const record = this.usersById.get(id);
    return record ? toAuthUser(record) : null;
  }

  async createSession(input: CreateSessionInput): Promise<SessionRecord> {
    const record: SessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.sessionsByTokenHash.set(input.tokenHash, record);
    return record;
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date = new Date(),
  ): Promise<ActiveSessionLookup | null> {
    const session = this.sessionsByTokenHash.get(tokenHash);
    if (!session || session.revokedAt !== null || session.expiresAt <= now) {
      return null;
    }
    const user = await this.findUserById(session.userId);
    if (!user) {
      return null;
    }
    return { session, user };
  }

  async revokeSessionByTokenHash(tokenHash: string, now: Date = new Date()): Promise<boolean> {
    const session = this.sessionsByTokenHash.get(tokenHash);
    if (!session || session.revokedAt !== null) {
      return false;
    }
    session.revokedAt = now;
    return true;
  }
}
